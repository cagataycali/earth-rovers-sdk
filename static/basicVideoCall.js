/*
 *  These procedures use Agora Video Call SDK for Web to enable local and remote
 *  users to join and leave a Video Call channel managed by Agora Platform.
 */

/*
 *  Create an {@link https://docs.agora.io/en/Video/API%20Reference/web_ng/interfaces/iagorartcclient.html|AgoraRTCClient} instance.
 *
 * @param {string} mode - The {@link https://docs.agora.io/en/Voice/API%20Reference/web_ng/interfaces/clientconfig.html#mode| streaming algorithm} used by Agora SDK.
 * @param  {string} codec - The {@link https://docs.agora.io/en/Voice/API%20Reference/web_ng/interfaces/clientconfig.html#codec| client codec} used by the browser.
 */
var client;

/*
 * Clear the video and audio tracks used by `client` on initiation.
 */
var localTracks = {
  videoTrack: null,
  audioTrack: null,
};

/*
 * On initiation no users are connected.
 */
var remoteUsers = {};

/*
 * Subscription queue to serialize subscribe calls (prevents WebRTC negotiation conflicts)
 */
var subscriptionQueue = [];
var isProcessingSubscription = false;

/*
 * On initiation. `client` is not attached to any project or channel for any specific user.
 */
var options = {
  appid: null,
  channel: null,
  uid: null,
  token: null,
};

// you can find all the agora preset video profiles here https://docs.agora.io/en/Voice/API%20Reference/web_ng/globals.html#videoencoderconfigurationpreset
var videoProfiles = [
  {
    label: "360p_7",
    detail: "480×360, 15fps, 320Kbps",
    value: "360p_7",
  },
  {
    label: "360p_8",
    detail: "480×360, 30fps, 490Kbps",
    value: "360p_8",
  },
  {
    label: "480p_1",
    detail: "640×480, 15fps, 500Kbps",
    value: "480p_1",
  },
  {
    label: "480p_2",
    detail: "640×480, 30fps, 1000Kbps",
    value: "480p_2",
  },
  {
    label: "720p_1",
    detail: "1280×720, 15fps, 1130Kbps",
    value: "720p_1",
  },
  {
    label: "720p_2",
    detail: "1280×720, 30fps, 2000Kbps",
    value: "720p_2",
  },
  {
    label: "1080p_1",
    detail: "1920×1080, 15fps, 2080Kbps",
    value: "1080p_1",
  },
  {
    label: "1080p_2",
    detail: "1920×1080, 30fps, 3000Kbps",
    value: "1080p_2",
  },
];
var curVideoProfile;
AgoraRTC.onAutoplayFailed = () => {
  alert("click to start autoplay!");
};
AgoraRTC.onMicrophoneChanged = async (changedDevice) => {
  // When plugging in a device, switch to a device that is newly plugged in.
  if (changedDevice.state === "ACTIVE") {
    localTracks.audioTrack.setDevice(changedDevice.device.deviceId);
    // Switch to an existing device when the current device is unplugged.
  } else if (
    changedDevice.device.label === localTracks.audioTrack.getTrackLabel()
  ) {
    const oldMicrophones = await AgoraRTC.getMicrophones();
    oldMicrophones[0] &&
      localTracks.audioTrack.setDevice(oldMicrophones[0].deviceId);
  }
};
AgoraRTC.onCameraChanged = async (changedDevice) => {
  // When plugging in a device, switch to a device that is newly plugged in.
  if (changedDevice.state === "ACTIVE") {
    localTracks.videoTrack.setDevice(changedDevice.device.deviceId);
    // Switch to an existing device when the current device is unplugged.
  } else if (
    changedDevice.device.label === localTracks.videoTrack.getTrackLabel()
  ) {
    const oldCameras = await AgoraRTC.getCameras();
    oldCameras[0] && localTracks.videoTrack.setDevice(oldCameras[0].deviceId);
  }
};
async function initDevices() {
  mics = await AgoraRTC.getMicrophones();
  const audioTrackLabel = localTracks.audioTrack.getTrackLabel();
  currentMic = mics.find((item) => item.label === audioTrackLabel);
  $(".mic-input").val(currentMic.label);
  $(".mic-list").empty();
  mics.forEach((mic) => {
    $(".mic-list").append(`<a class="dropdown-item" href="#">${mic.label}</a>`);
  });

  cams = await AgoraRTC.getCameras();
  const videoTrackLabel = localTracks.videoTrack.getTrackLabel();
  currentCam = cams.find((item) => item.label === videoTrackLabel);
  $(".cam-input").val(currentCam.label);
  $(".cam-list").empty();
  cams.forEach((cam) => {
    $(".cam-list").append(`<a class="dropdown-item" href="#">${cam.label}</a>`);
  });
}
async function switchCamera(label) {
  currentCam = cams.find((cam) => cam.label === label);
  $(".cam-input").val(currentCam.label);
  // switch device of local video track.
  await localTracks.videoTrack.setDevice(currentCam.deviceId);
}
async function switchMicrophone(label) {
  currentMic = mics.find((mic) => mic.label === label);
  $(".mic-input").val(currentMic.label);
  // switch device of local audio track.
  await localTracks.audioTrack.setDevice(currentMic.deviceId);
}
function initVideoProfiles() {
  videoProfiles.forEach((profile) => {
    $(".profile-list").append(
      `<a class="dropdown-item" label="${profile.label}" href="#">${profile.label}: ${profile.detail}</a>`
    );
  });
  curVideoProfile = videoProfiles.find((item) => item.label == "480p_1");
  $(".profile-input").val(`${curVideoProfile.detail}`);
}
async function changeVideoProfile(label) {
  curVideoProfile = videoProfiles.find((profile) => profile.label === label);
  $(".profile-input").val(`${curVideoProfile.detail}`);
  // change the local video track`s encoder configuration
  localTracks.videoTrack &&
    (await localTracks.videoTrack.setEncoderConfiguration(
      curVideoProfile.value
    ));
}

/*
 * When this page is called with parameters in the URL, this procedure
 * attempts to join a Video Call channel using those parameters.
 */
$(() => {
  initVideoProfiles();
  $(".profile-list").delegate("a", "click", function (e) {
    changeVideoProfile(this.getAttribute("label"));
  });
  var urlParams = new URL(location.href).searchParams;
  options.appid = urlParams.get("appid");
  options.channel = urlParams.get("channel");
  options.token = urlParams.get("token");
  options.uid = urlParams.get("uid");
  if (options.appid && options.channel) {
    $("#uid").val(options.uid);
    $("#appid").val(options.appid);
    $("#token").val(options.token);
    $("#channel").val(options.channel);
    $("#join-form").submit();
  }
});

/*
 * When a user clicks Join or Leave in the HTML form, this procedure gathers the information
 * entered in the form and calls join asynchronously. The UI is updated to match the options entered
 * by the user.
 */
$("#join-form").submit(async function (e) {
  e.preventDefault();
  $("#join").attr("disabled", true);
  try {
    client = AgoraRTC.createClient({
      mode: "rtc",
      codec: getCodec(),
    });
    options.channel = $("#channel").val();
    options.uid = Number($("#uid").val());
    options.appid = $("#appid").val();
    options.token = $("#token").val();
    await join();
    if (options.token) {
      $("#success-alert-with-token").css("display", "block");
    } else {
      $("#success-alert a").attr(
        "href",
        `index.html?appid=${options.appid}&channel=${options.channel}&token=${options.token}`
      );
      $("#success-alert").css("display", "block");
    }
  } catch (error) {
    console.error(error);
  } finally {
    $("#leave").attr("disabled", false);
  }
});

/*
 * Called when a user clicks Leave in order to exit a channel.
 */
$("#leave").click(function (e) {
  leave();
});
$("#agora-collapse").on("show.bs.collapse	", function () {
  initDevices();
});
$(".cam-list").delegate("a", "click", function (e) {
  switchCamera(this.text);
});
$(".mic-list").delegate("a", "click", function (e) {
  switchMicrophone(this.text);
});

/*
 * Join a channel, then create local video and audio tracks and publish them to the channel.
 */
async function join() {
  // Add an event listener to play remote tracks when remote user publishes.
  client.on("user-published", handleUserPublished);
  client.on("user-unpublished", handleUserUnpublished);
  options.uid = await client.join(
    options.appid,
    options.channel,
    options.token || null,
    options.uid || null
  );
  $("#captured-frames").css("display", DEBUG_MODE ? "block" : "none");
}

/*
 * Stop all local and remote tracks then leave the channel.
 */
async function leave() {
  for (trackName in localTracks) {
    var track = localTracks[trackName];
    if (track) {
      track.stop();
      track.close();
      localTracks[trackName] = undefined;
    }
  }

  // Remove remote users and player views.
  remoteUsers = {};
  // Clear subscription queue
  subscriptionQueue = [];
  isProcessingSubscription = false;
  $("#remote-playerlist").html("");

  // leave the channel
  await client.leave();
  $("#local-player-name").text("");
  $("#join").attr("disabled", false);
  $("#leave").attr("disabled", true);
  $("#joined-setup").css("display", "none");
  console.log("client leaves channel success");
}

/*
 * Process subscription queue one at a time to prevent WebRTC negotiation conflicts
 */
async function processSubscriptionQueue() {
  if (isProcessingSubscription || subscriptionQueue.length === 0) {
    return;
  }

  isProcessingSubscription = true;

  while (subscriptionQueue.length > 0) {
    const { user, mediaType, resolve, reject } = subscriptionQueue.shift();
    const uid = user.uid;

    try {
      console.log(`Processing subscription for ${uid} ${mediaType}`);
      await client.subscribe(user, mediaType);
      console.log(`subscribe success for ${uid} ${mediaType}`);

      if (mediaType === "video") {
        const playerWidth =
          uid === 1001 ? "540px" : uid === 1000 ? "1024px" : "auto";
        const playerHeight =
          uid === 1001 ? "360px" : uid === 1000 ? "576px" : "auto";

        // Check if player already exists
        if ($(`#player-wrapper-${uid}`).length === 0) {
          const player = $(`
            <div id="player-wrapper-${uid}">
              <p class="player-name">(${uid})</p>
              <div id="player-${uid}" class="player" style="width: ${playerWidth}; height: ${playerHeight};"></div>
            </div>
          `);
          $("#remote-playerlist").append(player);
        }
        user.videoTrack.play(`player-${uid}`);

        // Check if captured frame div already exists
        if ($(`#captured-frame-${uid}`).length === 0) {
          const capturedFrameDiv = $(`
            <div id="captured-frame-${uid}" style="width: ${playerWidth}; height: ${playerHeight}; display: ${
            DEBUG_MODE ? "block" : "none"
          };">
              <p>Captured Frames (${uid})</p>
              <img id="captured-image-${uid}" style="width: 100%; height: 100%; object-fit: contain;">
              <button id="download-frame-${uid}" class="btn btn-primary mt-2">Download Frame</button>
              <button id="download-base64-${uid}" class="btn btn-secondary mt-2 ml-2">Download Base64</button>
            </div>
          `);
          $("#captured-frames").append(capturedFrameDiv);
        }

        user.videoTrack.captureEnabled = true;
      }
      if (mediaType === "audio") {
        // Do NOT leak the rover's remote audio out the local (MacBook) speakers
        // when we're bridging audio programmatically for the voice agent.
        // window.__localAudioPlayback defaults to false (set true to monitor).
        if (window.__localAudioPlayback === true) {
          user.audioTrack.play();
        }
      }

      resolve();
    } catch (error) {
      console.error(`subscribe error for ${uid} ${mediaType}:`, error);
      reject(error);
    }

    // Small delay between subscriptions to let WebRTC settle
    await new Promise(r => setTimeout(r, 100));
  }

  isProcessingSubscription = false;
}

/*
 * Add the local use to a remote channel.
 * Queues subscriptions to process them sequentially.
 *
 * @param  {IAgoraRTCRemoteUser} user - The {@link  https://docs.agora.io/en/Voice/API%20Reference/web_ng/interfaces/iagorartcremoteuser.html| remote user} to add.
 * @param {trackMediaType - The {@link https://docs.agora.io/en/Voice/API%20Reference/web_ng/interfaces/itrack.html#trackmediatype | media type} to add.
 */
async function subscribe(user, mediaType) {
  return new Promise((resolve, reject) => {
    subscriptionQueue.push({ user, mediaType, resolve, reject });
    processSubscriptionQueue();
  });
}

/*
 * Add a user who has subscribed to the live channel to the local interface.
 *
 * @param  {IAgoraRTCRemoteUser} user - The {@link  https://docs.agora.io/en/Voice/API%20Reference/web_ng/interfaces/iagorartcremoteuser.html| remote user} to add.
 * @param {trackMediaType - The {@link https://docs.agora.io/en/Voice/API%20Reference/web_ng/interfaces/itrack.html#trackmediatype | media type} to add.
 */
async function handleUserPublished(user, mediaType) {
  const id = user.uid;
  remoteUsers[id] = user;
  try {
    await subscribe(user, mediaType);
  } catch (error) {
    console.error(`Failed to subscribe to user ${id} ${mediaType}:`, error);
  }
}

/*
 * Remove the user specified from the channel in the local interface.
 *
 * @param  {string} user - The {@link  https://docs.agora.io/en/Voice/API%20Reference/web_ng/interfaces/iagorartcremoteuser.html| remote user} to remove.
 */
function handleUserUnpublished(user, mediaType) {
  if (mediaType === "video") {
    const id = user.uid;
    delete remoteUsers[id];
    $(`#player-wrapper-${id}`).remove();
  }
}
function getCodec() {
  var radios = document.getElementsByName("radios");
  var value;
  for (var i = 0; i < radios.length; i++) {
    if (radios[i].checked) {
      value = radios[i].value;
    }
  }
  return value;
}

async function captureFrameAsBase64(videoTrack) {
  const frame = await videoTrack.getCurrentFrameData();
  const canvas = document.createElement("canvas");
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext("2d");
  ctx.putImageData(frame, 0, 0);
  return canvas.toDataURL(
    `image/${window.imageParams["imageFormat"]}`,
    window.imageParams["imageQuality"]
  );
}

// Add at the beginning of the file
const DEBUG_MODE = false;
const lastBase64Frames = {};

// Function to get the latest base64 frame for a specific UID
async function getLastBase64Frame(uid) {
  const user = remoteUsers[uid];
  if (!user || !user.videoTrack || !user.videoTrack.captureEnabled) {
    return null;
  }

  const base64Frame = await captureFrameAsBase64(user.videoTrack);
  lastBase64Frames[uid] = base64Frame;
  return base64Frame;
}

function initializeImageParams({ imageFormat, imageQuality }) {
  window.imageParams = { imageFormat, imageQuality };
}
window.initializeImageParams = initializeImageParams;
window.getLastBase64Frame = getLastBase64Frame;

/*
 * Toggle mute/unmute for remote audio tracks (rover stream).
 * Does not affect browser-generated audio (e.g. TTS playback).
 */
var remoteAudioMuted = false;
function toggleRemoteAudio() {
  remoteAudioMuted = !remoteAudioMuted;
  Object.values(remoteUsers).forEach((user) => {
    if (user.audioTrack) {
      user.audioTrack.setVolume(remoteAudioMuted ? 0 : 100);
    }
  });
  var btn = document.getElementById("mute-remote");
  if (btn) {
    btn.textContent = remoteAudioMuted
      ? "Unmute Remote Audio"
      : "Mute Remote Audio";
    btn.classList.toggle("btn-secondary", !remoteAudioMuted);
    btn.classList.toggle("btn-danger", remoteAudioMuted);
  }
}
window.toggleRemoteAudio = toggleRemoteAudio;

/*
 * Play an audio file through the Agora RTC channel so it reaches the rover's speaker.
 * @param {string} audioUrl - URL to the audio file (served from /static/)
 */
async function playAudioToRover(audioUrl) {
  const response = await fetch(audioUrl);
  const arrayBuffer = await response.arrayBuffer();
  const audioContext = new AudioContext({ sampleRate: 48000 });
  const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

  const destination = audioContext.createMediaStreamDestination();
  const source = audioContext.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(destination);

  const audioTrack = AgoraRTC.createCustomAudioTrack({
    mediaStreamTrack: destination.stream.getAudioTracks()[0],
  });

  await client.publish(audioTrack);
  source.start(0);

  return new Promise((resolve) => {
    source.onended = async () => {
      await client.unpublish(audioTrack);
      audioTrack.close();
      await audioContext.close();
      resolve("done");
    };
  });
}
window.playAudioToRover = playAudioToRover;

/* ============================================================
 * Rover MIC capture → PCM16 ring buffer (polled by Python /mic)
 * Taps the rover's remote Agora audioTrack, downsamples to
 * target sample rate (default 16k), buffers base64 PCM16 chunks.
 * ============================================================ */
window.__roverMic = {
  buffer: [],        // array of base64 PCM16 strings
  ts: [],            // performance-clock seconds at the end of each chunk (same clock as the speaker's start_s)
  maxChunks: 200,    // ring cap (~ a few seconds)
  ctx: null,
  node: null,
  src: null,
  running: false,
  targetRate: 16000,
};

function _floatTo16BitPCM(float32) {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    let s = Math.max(-1, Math.min(1, float32[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function _downsample(float32, inRate, outRate) {
  if (outRate === inRate) return float32;
  const ratio = inRate / outRate;
  const newLen = Math.round(float32.length / ratio);
  const result = new Float32Array(newLen);
  let pos = 0, idx = 0;
  while (pos < newLen) {
    const next = Math.round((pos + 1) * ratio);
    let sum = 0, count = 0;
    for (let i = idx; i < next && i < float32.length; i++) { sum += float32[i]; count++; }
    result[pos] = count ? sum / count : 0;
    pos++; idx = next;
  }
  return result;
}

function _b64FromInt16(int16) {
  const bytes = new Uint8Array(int16.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/* The rover's current remote audio MediaStreamTrack (a live one if there is one), or null.
 * Agora hands out a NEW track whenever the rover reconnects or re-publishes audio. */
function _roverMicTrack() {
  const tracks = [];
  const add = (u) => {
    const t = u && u.audioTrack;
    const mst = t && (t.getMediaStreamTrack ? t.getMediaStreamTrack() : t._mediaStreamTrack);
    if (mst) tracks.push(mst);
  };
  try {
    if (typeof remoteUsers !== "undefined" && remoteUsers) {
      for (const k in remoteUsers) add(remoteUsers[k]);
    }
  } catch (e) {}
  try {
    if (typeof client !== "undefined" && client && client.remoteUsers) client.remoteUsers.forEach(add);
  } catch (e) {}
  return tracks.find((t) => t.readyState === "live") || tracks[0] || null;
}

/* Point the running capture graph at the rover's current track. Without this the capture
 * stays on the old, ended track after a reconnect and hands out pure silence (all zeros). */
function _healRoverMic() {
  const M = window.__roverMic;
  if (!M.running || !M.ctx) return;
  const mst = _roverMicTrack();
  if (!mst || (M.mst && M.mst.id === mst.id && M.mst.readyState === "live")) return;
  try { if (M.src) M.src.disconnect(); } catch (e) {}
  M.mst = mst;
  M.src = M.ctx.createMediaStreamSource(new MediaStream([mst]));
  M.src.connect(M.node);
  M.reattached = (M.reattached || 0) + 1;
  console.log(`rover mic re-attached to track ${mst.id} (${M.reattached})`);
}

/* Start capturing rover mic. Returns true if a remote audio track was found. */
async function startRoverMicCapture(targetRate) {
  const M = window.__roverMic;
  M.targetRate = targetRate || 16000;
  if (M.running) { _healRoverMic(); return true; }

  const mst = _roverMicTrack();
  if (!mst) return false;

  const stream = new MediaStream([mst]);
  M.mst = mst;
  M.ctx = new AudioContext();
  M.src = M.ctx.createMediaStreamSource(stream);
  // ScriptProcessor: widely supported in Chromium, no worklet file needed.
  M.node = M.ctx.createScriptProcessor(4096, 1, 1);
  const inRate = M.ctx.sampleRate;
  M.node.onaudioprocess = (ev) => {
    const input = ev.inputBuffer.getChannelData(0);
    const ds = _downsample(input, inRate, M.targetRate);
    const pcm16 = _floatTo16BitPCM(ds);
    M.buffer.push(_b64FromInt16(pcm16));
    M.ts.push(performance.now() / 1000);
    if (M.buffer.length > M.maxChunks) { M.buffer.shift(); M.ts.shift(); }
  };
  M.src.connect(M.node);
  // Keep the ScriptProcessor graph alive WITHOUT playing the rover mic out
  // the local (MacBook) speakers: route through a zero-gain node to the
  // destination. connect(ctx.destination) directly WOULD leak audio locally.
  M._silent = M.ctx.createGain();
  M._silent.gain.value = 0;
  M.node.connect(M._silent);
  M._silent.connect(M.ctx.destination);
  M.running = true;
  return true;
}

/* Drain and return all buffered base64 PCM16 chunks. */
function drainRoverMic() {
  const M = window.__roverMic;
  try { _healRoverMic(); } catch (e) {}
  const chunks = M.buffer, ts = M.ts;
  M.buffer = []; M.ts = [];
  return { rate: M.targetRate, chunks: chunks, ts: ts, now: performance.now() / 1000 };
}

function stopRoverMicCapture() {
  const M = window.__roverMic;
  try { if (M.node) M.node.disconnect(); } catch (e) {}
  try { if (M._silent) M._silent.disconnect(); } catch (e) {}
  try { if (M.src) M.src.disconnect(); } catch (e) {}
  try { if (M.ctx) M.ctx.close(); } catch (e) {}
  M.running = false; M.buffer = []; M.ts = []; M.mst = null;
  return true;
}

window.startRoverMicCapture = startRoverMicCapture;
window.drainRoverMic = drainRoverMic;
window.stopRoverMicCapture = stopRoverMicCapture;

/* ============================================================
 * Raw PCM16 → rover speaker (real-time bidi output path).
 * Maintains ONE persistent custom audio track published to the
 * Agora channel; queued PCM chunks are scheduled back-to-back.
 * ============================================================ */
window.__roverOut = { ctx: null, track: null, nextTime: 0, published: false, rate: 24000, sources: new Set() };

async function startRoverSpeaker(rate) {
  const O = window.__roverOut;
  O.rate = rate || 24000;
  if (O.published) return true;
  O.ctx = new AudioContext({ sampleRate: O.rate });
  const dest = O.ctx.createMediaStreamDestination();
  O._dest = dest;
  O.track = AgoraRTC.createCustomAudioTrack({
    mediaStreamTrack: dest.stream.getAudioTracks()[0],
  });
  await client.publish(O.track);
  O.published = true;
  O.nextTime = O.ctx.currentTime;
  return true;
}

/* Enqueue base64 PCM16 mono @ O.rate, schedule for playback into rover. */
function pushRoverAudio(b64) {
  const O = window.__roverOut;
  if (!O.published || !O.ctx) return false;
  const bin = atob(b64);
  const len = bin.length / 2;
  const i16 = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const lo = bin.charCodeAt(i * 2), hi = bin.charCodeAt(i * 2 + 1);
    let v = (hi << 8) | lo;
    if (v >= 0x8000) v -= 0x10000;
    i16[i] = v;
  }
  const f32 = new Float32Array(len);
  for (let i = 0; i < len; i++) f32[i] = i16[i] / 0x8000;
  const buf = O.ctx.createBuffer(1, len, O.rate);
  buf.copyToChannel(f32, 0);
  const src = O.ctx.createBufferSource();
  src.buffer = buf;
  src.connect(O._dest);
  const now = O.ctx.currentTime;
  if (O.nextTime < now) O.nextTime = now;
  src.start(O.nextTime);
  const startS = performance.now() / 1000 + (O.nextTime - now);   // when this chunk starts, performance clock
  O.nextTime += buf.duration;
  // Keep every scheduled chunk so clearRoverAudio can really stop them: the model streams a
  // reply faster than real time, so most of it is already scheduled when the owner interrupts.
  O.sources.add(src);
  src.onended = () => O.sources.delete(src);
  return { queued_s: Math.max(0.001, O.nextTime - O.ctx.currentTime), start_s: startS };
}

/* Stop everything scheduled, including chunks already playing. Returns seconds dropped. */
function clearRoverAudio() {
  const O = window.__roverOut;
  if (!O.ctx) return 0;
  const dropped = Math.max(0, O.nextTime - O.ctx.currentTime);
  for (const s of O.sources) {
    try { s.onended = null; s.stop(); } catch (e) {}
    try { s.disconnect(); } catch (e) {}
  }
  O.sources.clear();
  O.nextTime = O.ctx.currentTime;
  return dropped;
}

/* Seconds of audio still queued for the rover speaker. */
function roverSpeakerQueued() {
  const O = window.__roverOut;
  return O.ctx ? Math.max(0, O.nextTime - O.ctx.currentTime) : 0;
}

async function stopRoverSpeaker() {
  const O = window.__roverOut;
  try { if (O.published && O.track) { await client.unpublish(O.track); O.track.close(); } } catch (e) {}
  try { if (O.ctx) await O.ctx.close(); } catch (e) {}
  O.published = false; O.ctx = null; O.track = null; O.sources = new Set();
  return true;
}

window.startRoverSpeaker = startRoverSpeaker;
window.pushRoverAudio = pushRoverAudio;
window.clearRoverAudio = clearRoverAudio;
window.roverSpeakerQueued = roverSpeakerQueued;
window.stopRoverSpeaker = stopRoverSpeaker;
