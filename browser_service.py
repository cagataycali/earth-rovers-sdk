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
                self.browser = await launch(
                    executablePath=executable_path,
                    headless=True,
                    userDataDir=self._user_data_dir,
                    args=[
                        "--ignore-certificate-errors",
                        "--no-sandbox",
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
                self.browser = None
                self.page = None
                await self.close_browser()
                raise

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

    async def push_rover_audio(self, b64: str) -> bool:
        await self.initialize_browser()
        return bool(await self.page.evaluate(
            "(b) => window.pushRoverAudio(b)", b64))

    async def clear_rover_audio(self) -> bool:
        if not self.page:
            return True
        return bool(await self.page.evaluate("() => window.clearRoverAudio()"))

    async def stop_rover_speaker(self) -> bool:
        if not self.page:
            return True
        return bool(await self.page.evaluate("() => window.stopRoverSpeaker()"))

    async def close_browser(self):
        if self.browser:
            await self.browser.close()
            self.browser = None
            self.page = None
