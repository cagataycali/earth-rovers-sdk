import os
import time
import asyncio
import shutil
from pyppeteer import launch
from dotenv import load_dotenv

load_dotenv()

# Configuration from environment variables with defaults
FORMAT = os.getenv("IMAGE_FORMAT", "png")
QUALITY = float(os.getenv("IMAGE_QUALITY", "1.0"))
HAS_REAR_CAMERA = os.getenv("HAS_REAR_CAMERA", "False").lower() == "true"

if FORMAT not in ["png", "jpeg", "webp"]:
    raise ValueError("Invalid image format. Supported formats: png, jpeg, webp")

if QUALITY < 0 or QUALITY > 1:
    raise ValueError("Invalid image quality. Quality should be between 0 and 1")


class BrowserService:
    def __init__(self):
        self.browser = None
        self.page = None
        self.default_viewport = {"width": 3840, "height": 2160}
        # FIXED profile dir → pyppeteer reuses ONE profile forever instead of
        # creating a new random tmp profile (~127MB) on every launch(). This
        # was the root cause of the 449GB .dev_profile/tmpXXXX leak.
        self._user_data_dir = os.getenv(
            "CHROME_USER_DATA_DIR", "/root/.local/share/pyppeteer/scout_profile"
        )
        # Serialize browser init so concurrent frame/data requests don't race
        # (multiple page.goto / page.click on a half-built page → NoneType errors,
        #  and ERR_ABORTED from piling requests onto a single Chrome tab).
        self._init_lock = asyncio.Lock()

    async def initialize_browser(self):
        # Fast path: already initialized.
        if self.browser and self.page:
            return
        async with self._init_lock:
            # Double-check inside the lock — another coroutine may have just
            # finished initializing while we were waiting.
            if self.browser and self.page:
                return
            try:
                executable_path = os.getenv(
                    "CHROME_EXECUTABLE_PATH",
                    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                )
                self._kill_profile_chromium()     # a leftover from a failed init holds the lock
                self.browser = await launch(
                    executablePath=executable_path,
                    headless=True,
                    userDataDir=self._user_data_dir,
                    args=[
                        "--ignore-certificate-errors",
                        "--no-sandbox",
                        "--disable-dev-shm-usage",
                        "--autoplay-policy=no-user-gesture-required",
                        "--use-fake-ui-for-media-stream",
                        f"--window-size={self.default_viewport['width']},{self.default_viewport['height']}",
                    ],
                )
                self.page = await self.browser.newPage()
                await self.page.setViewport(self.default_viewport)
                await self.page.setExtraHTTPHeaders(
                    {"Accept-Language": "en-US,en;q=0.9"}
                )
                sdk_port = os.getenv("SDK_PORT", "8000")
                await self.page.goto(
                    f"http://127.0.0.1:{sdk_port}/sdk",
                    {"waitUntil": "networkidle2"},
                )
                await self.page.click("#join")
                await self.page.waitForSelector("video")
                await self.page.waitForSelector("#map")
                await self.page.setViewport(self.default_viewport)

                await self.page.waitFor(2000)

                call = f"""() => {{
                    window.initializeImageParams({{
                        imageFormat: "{FORMAT}",
                        imageQuality: {QUALITY}
                    }});
                }}"""
                await self.page.evaluate(call)
            except Exception as e:
                print(f"Error initializing browser: {e}")
                # Close BEFORE forgetting it: nulling self.browser first made close_browser() a
                # no-op, so the Chromium lived on holding the profile's SingletonLock and every
                # retry died with "Browser closed unexpectedly" (and left zombies behind).
                browser, self.browser, self.page = self.browser, None, None
                if browser is not None:
                    try:
                        await asyncio.wait_for(browser.close(), 10)
                    except Exception:
                        pass
                self._kill_profile_chromium()
                raise

    def _kill_profile_chromium(self) -> None:
        """Kill any Chromium still running on our profile dir and drop its stale locks.

        Only one Chromium may own a user-data-dir; an orphan from an earlier failed launch
        makes every new launch abort. This SDK is the only user of the profile."""
        import glob
        import signal
        import subprocess
        try:
            out = subprocess.run(["pgrep", "-f", f"user-data-dir={self._user_data_dir}"],
                                 capture_output=True, text=True, timeout=5).stdout.split()
            for pid in out:
                try:
                    os.kill(int(pid), signal.SIGKILL)
                except (ProcessLookupError, ValueError, PermissionError):
                    pass
            for f in glob.glob(os.path.join(self._user_data_dir, "Singleton*")):
                try:
                    os.unlink(f)
                except OSError:
                    pass
            if out:
                time.sleep(0.2)                       # let the kills land before reaping
        except Exception as e:
            print(f"profile cleanup skipped: {e}")
        self._reap_children()

    @staticmethod
    def _reap_children() -> int:
        """Collect our own exited children (Chromium we launched or killed).

        tini (compose `init: true`) only reaps orphans; a child of this process stays a
        zombie until we wait() on it, and each failed launch while the rover is offline
        left one or more behind (2,500+ in a day). Only zombies are touched."""
        me, n = os.getpid(), 0
        for d in os.listdir("/proc"):
            if not d.isdigit():
                continue
            try:
                with open(f"/proc/{d}/stat") as f:
                    st = f.read()
                state, ppid = st[st.rindex(")") + 2:].split()[:2]
                if state == "Z" and int(ppid) == me:
                    os.waitpid(int(d), os.WNOHANG)
                    n += 1
            except (OSError, ValueError, ChildProcessError):
                continue
        return n

    def is_ready(self) -> bool:
        return bool(self.browser and self.page)

    async def video_alive(self) -> bool:
        """True when the rover's front video element exists and carries pixels.
        After a rover power-cycle Agora fires user-unpublished, the page removes
        #player-1000, and nothing re-creates it — this is what the watchdog polls."""
        if not self.is_ready():
            return False
        try:
            return bool(await self.page.evaluate(
                """() => {
                    const v = document.querySelector('#player-1000 video');
                    return !!v && v.videoWidth > 0;
                }"""
            ))
        except Exception:
            return False

    async def rejoin(self) -> None:
        """Re-establish the Agora session on the existing tab (reload + #join).
        Falls back to a full Chrome relaunch if the page is wedged."""
        async with self._init_lock:
            if self.page:
                try:
                    await self.page.reload({"waitUntil": "networkidle2"})
                    await self.page.click("#join")
                    await self.page.waitForSelector("video", {"timeout": 30000})
                    await self.page.waitForSelector("#map", {"timeout": 30000})
                    await self.page.waitFor(2000)
                    await self.page.evaluate(f"""() => {{
                        window.initializeImageParams({{
                            imageFormat: "{FORMAT}",
                            imageQuality: {QUALITY}
                        }});
                    }}""")
                    return
                except Exception as e:
                    print(f"rejoin via reload failed ({e}); relaunching browser")
            await self.close_browser()
        await self.initialize_browser()

    async def take_screenshot(self, video_output_folder: str, elements: list):
        await self.initialize_browser()

        dimensions = await self.page.evaluate(
            """() => {
            return {
                width: Math.max(document.documentElement.scrollWidth, window.innerWidth),
                height: Math.max(document.documentElement.scrollHeight, window.innerHeight),
            }
        }"""
        )

        if (
            dimensions["width"] > self.default_viewport["width"]
            or dimensions["height"] > self.default_viewport["height"]
        ):
            await self.page.setViewport(dimensions)

        element_map = {"front": "#player-1000", "rear": "#player-1001", "map": "#map"}

        screenshots = {}
        for name in elements:
            if name in element_map:
                element_id = element_map[name]
                output_path = f"{video_output_folder}/{name}.png"
                element = await self.page.querySelector(element_id)
                if element:
                    start_time = time.time()  # Start time
                    await element.screenshot({"path": output_path})
                    end_time = time.time()  # End time
                    elapsed_time = (
                        end_time - start_time
                    ) * 1000  # Convert to milliseconds
                    print(f"Screenshot for {name} took {elapsed_time:.2f} ms")
                    screenshots[name] = output_path
                else:
                    print(f"Element {element_id} not found")
            else:
                print(f"Invalid element name: {name}")

        return screenshots

    async def data(self) -> dict:
        await self.initialize_browser()

        bot_data = await self.page.evaluate(
            """() => {
        return window.rtm_data;
        }"""
        )

        return bot_data

    async def front(self) -> str:
        await self.initialize_browser()

        front_frame = await self.page.evaluate(
            """() => {
        return getLastBase64Frame(1000) || null;
        }"""
        )

        return front_frame

    async def rear(self) -> str:
        await self.initialize_browser()

        rear_frame = await self.page.evaluate(
            """() => {
        return getLastBase64Frame(1001) || null;
        }"""
        )

        return rear_frame

    async def send_message(self, message: dict):
        await self.initialize_browser()

        await self.page.evaluate(
            """(message) => {
                window.sendMessage(message);
            }""",
            message,
        )

    async def speak(self, audio_url: str):
        await self.initialize_browser()

        result = await self.page.evaluate(
            """async (audioUrl) => {
                return await window.playAudioToRover(audioUrl);
            }""",
            audio_url,
        )

        return result

    # ---- Rover audio bridge (mic in / raw speaker out) ----
    async def start_rover_mic(self, target_rate: int = 16000) -> bool:
        await self.initialize_browser()
        return bool(await self.page.evaluate(
            "(r) => window.startRoverMicCapture(r)", target_rate))

    async def drain_rover_mic(self) -> dict:
        await self.initialize_browser()
        return await self.page.evaluate("() => window.drainRoverMic()")

    async def stop_rover_mic(self) -> bool:
        if not self.page:
            return True
        return bool(await self.page.evaluate("() => window.stopRoverMicCapture()"))

    async def start_rover_speaker(self, rate: int = 24000) -> bool:
        await self.initialize_browser()
        return bool(await self.page.evaluate(
            "(r) => window.startRoverSpeaker(r)", rate))

    async def push_rover_audio(self, b64: str):
        """Queue audio for the rover speaker. Returns {queued_s, start_s} (start_s: when the
        chunk starts playing, on the browser's performance clock, the clock /rover-mic stamps
        its chunks with), or False if the speaker is not started."""
        await self.initialize_browser()
        return await self.page.evaluate("(b) => window.pushRoverAudio(b)", b64)

    async def clear_rover_audio(self) -> float:
        """Stop all queued rover-speaker audio now. Returns seconds dropped."""
        if not self.page:
            return 0.0
        return float(await self.page.evaluate("() => window.clearRoverAudio()") or 0.0)

    async def rover_speaker_queued(self) -> float:
        if not self.page:
            return 0.0
        return float(await self.page.evaluate(
            "() => (window.roverSpeakerQueued ? window.roverSpeakerQueued() : 0)") or 0.0)

    async def stop_rover_speaker(self) -> bool:
        if not self.page:
            return True
        return bool(await self.page.evaluate("() => window.stopRoverSpeaker()"))

    async def close_browser(self):
        if self.browser:
            await self.browser.close()
            self.browser = None
            self.page = None
