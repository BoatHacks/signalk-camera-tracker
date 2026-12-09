# Camera findings: Dahua DH-SD3C405DB-GNY-A-PV

Hands-on tests on 2026-12-07, firmware 3.201.0000007.1.R, camera standing indoors on the
bench. Most numbers come from a single run at close range. Confirm them outdoors, on
distant objects, before relying on them.

All `/cgi-bin` calls use HTTP digest auth. No credentials or addresses belong in this file.

### Digest nonce shared between concurrent requests

Reusing one challenge (nonce and counter) for requests made at the same time got some of
them refused with a 401, which the plugin reported as "camera rejected the credentials"
(measured 2026-12-09 on the DH-SD3C405DB: none with one request at a time, about 7 % of
requests with four to eight at once, over 20 s runs of getStatus). Giving each request its
own challenge, a second round trip, gave none in about 950 requests at one to twelve at
once, and no lower throughput. The plugin now does that.

## What matters most for tracking

### The reported zoom is not the magnification

| `PositionABS` arg3 | `status.ZoomValue` | Measured magnification |
| ------------------ | ------------------ | ---------------------- |
| 1                  | 1.00x              | 1.00x                  |
| 16                 | 1.30x              | 1.15x                  |
| 32                 | 1.67x              | 1.36x                  |
| 48                 | 2.03x              | 1.59x                  |
| 64                 | 2.40x              | 1.85x                  |
| 80                 | 2.77x              | 2.09x                  |
| 96                 | 3.14x              | 2.35x                  |
| 112                | 3.51x              | 2.60x                  |
| 128                | 3.95x              | 2.90x                  |

- Roughly `measured = 1 + 0.65 * (reported - 1)`; interpolating the table is better.
- Continuous `ZoomTele` and `arg3 > 128` stop at the same point. Raising
  `VideoInZoom.ZoomLimit` to 8 changed nothing (digital zoom off).
- Horizontal view at full zoom measured about 28-30 degrees; the vendor page says 30.1.
- Vendor page: 94.9 to 30.1 degrees horizontal, 2.7-13.5 mm, "5x". The 94.9 degrees at 1x
  was **not** confirmed: tilt-shift readings at 1x scattered too much. Measure it
  separately; the wide end has strong barrel distortion.

### Tilt has play

The same reported angle points differently depending on the side it was approached from:

| Axis | Difference  | At        |
| ---- | ----------- | --------- |
| Tilt | 1.4 degrees | 1x        |
| Tilt | 2.0 degrees | full zoom |
| Pan  | 0.3 degrees | full zoom |

Measured at one pose (pan 53.75, tilt 43). Finishing every move from the same direction
should remove most of it; that has not been verified, nor how much overshoot is needed.

### Image stabilisation changes the field of view

`VideoImageControl[0].Stable=1` zooms the picture in by about 9.7% while
`ZoomValue` still reads the same. It is off. Its steadying effect is untested.

## Click to aim

`ptzBase.cgi?action=moveDirectly&channel=1&startPoint[0]=x&startPoint[1]=y&endPoint[0]=x&endPoint[1]=y`
with coordinates on a 0-8191 grid. Equal points centre on that spot; a box centres and
zooms. Within 1% of centre from a tilt of about 50 degrees; about 15% of the picture height
off in one try starting near straight down.

## Text overlay (target name, MMSI, "TRACKING")

ONVIF media service: `CreateOSD`, `SetOSD`, `DeleteOSD`. Four plain-text lines besides
date and time.

- Create the lines once, then `SetOSD`. Keep the returned tokens; they are not consecutive.
- **The first created line is stored as the channel name** (`ChannelTitle[0].Name`).
  Save and restore it if it matters.
- `DeleteOSD` hides a line but the camera keeps its text.
- `SetOSD` took 0.16-0.23 s during moves (5 tries, no stalls). Still, don't make aiming
  wait for it.
- Non-ASCII letters (umlauts, AE, O-slash, A-ring) render. Long text is cut at the picture
  edge, after about 65 characters.

### Native custom title (what the plugin uses with the Dahua backend)

`configManager.cgi?action=setConfig&VideoWidget[0].CustomTitle[1].Text=...` with
`EncodeBlend=true` and `Rect[0..3]` on the 0-8191 grid; `|` starts a new line. Appears in
snapshots.

- `VideoWidget[0].FontSize` is one size for all text, the date and time included. On the
  2560x1440 picture 16 and 24 are hard to read, 32 is small but readable, and 8 and 10
  (the setting found) draw larger than 48.
- Text sent in the same request as a new size is drawn in the old size: set the size
  first.
- In one test the 704x576 stream kept its text size when the setting changed.

### ONVIF overlays on this camera

Creating two lines also moved and overwrote the channel name and the second custom title,
and `DeleteOSD` left that text stored.

## Video

| Stream                                           | Format                          | Measured                 |
| ------------------------------------------------ | ------------------------------- | ------------------------ |
| `rtsp://.../cam/realmonitor?channel=1&subtype=0` | 2560x1440 H.265, 25 fps, G.711A | 1.9 Mbit/s               |
| `subtype=1`                                      | 704x576 H.265, 25 fps, G.711A   | 0.5 Mbit/s               |
| `/cgi-bin/mjpg/video.cgi?channel=1&subtype=1`    | MJPEG                           | about 10 fps, 1.6 Mbit/s |
| `/cgi-bin/snapshot.cgi?channel=1`                | JPEG, 2560x1440                 |                          |

MJPEG is the simplest thing for a browser. The sub stream can be set to H.264.

## Lights

- White light on/off: `coaxialControlIO.cgi?action=control&channel=1&info[0].Type=1&info[0].IO=1|2&info[0].TriggerMode=2`
  (the test used the equivalent RPC `CoaxialControlIO.control`). Works with night lighting
  set to infrared only. Commands averaged 150 ms, worst 570 ms.
- Infrared: `Lighting_V2` mode `Manual` / `Off` / `ZoomPrio` (normal). Visible effect was
  seen with day/night forced to `BlackWhite`.
- No red/blue or full-colour light control is reported.

A white light at the masthead can be mistaken for a navigation light. Don't switch it
automatically under way.

## Speaker

- Built-in warning sound: the `coaxialControlIO.cgi` call above with `Type=2`. **Very loud**,
  even with `Sound.AlarmSoundVolume=10`.
- It plays the file named in `Sound.AlarmSound`. Built-in files are in
  `/usr/data/audiofiles/` (a siren and 10 spoken warnings, 8 kHz 16-bit mono WAV).
- Own files: up to 10, 512 kB, 20 s, wav/pcm/mp3/aac, in `/mnt/mtd/audiofiles/`.
  - Log in via `RPC2_Login`.
  - Upload: multipart POST to `/RPC2_UploadFileWithName/mnt/mtd/audiofiles/<name>`.
  - Delete: RPC `FileManager.removeFiles` with `{"fileName": [path]}`.
- Loudness is set by the level inside the file: 26 dB below the built-in ones was
  comfortable indoors.

### Live audio

Streaming to the speaker works over Dahua's own talk stream (tested 2026-12-08). A 440 Hz
tone and a synthetic spoken sentence were heard; the sentence was clearly intelligible 1 m
away in a quiet room.

- URL: `rtsp://.../cam/realmonitor?channel=1&subtype=5&proto=Private3`, digest auth.
- `DESCRIBE` with `Require: www.onvif.org/ver20/backchannel`. The send track is
  `trackID=5`, `PCMA/8000`.
- `SETUP` tracks 1, 3 and 5 with `Transport: DH/AVP/TCP;unicast;interleaved=<2n>-<2n+1>`,
  then `PLAY`. Whether tracks 1 and 3 are needed is untested.
- Send on interleaved channel 10, paced in real time (80 ms per packet): `$`, channel,
  **4-byte** big-endian length, then a DHAV frame holding G.711A.
- Test level: `AudioOutputVolume` 30, audio peaking at -12 dB below full scale.

DHAV frame, little-endian, `length = 48 + payload bytes`:

| Offset | Bytes | Content                                                                 |
| ------ | ----- | ----------------------------------------------------------------------- |
| 0      | 8     | `DHAV`, `F0 00 01 00`                                                   |
| 8      | 4     | Sequence number                                                         |
| 12     | 4     | `length`                                                                |
| 16     | 4     | Date: `(year-2000)<<26 \| month<<22 \| day<<17 \| h<<12 \| m<<6 \| s`   |
| 20     | 2     | Millisecond counter                                                     |
| 22     | 2     | `10`, then the low byte of the sum of bytes 0-22                        |
| 24     | 8     | `83 01 0E 02`, `96 01 00 00`                                            |
| 32     | 8     | `88`, payload checksum (4 bytes, sum of `byte << (i % 4 * 8)`), 3 zeros |
| 40     | n     | G.711A payload                                                          |
| 40 + n | 8     | `dhav`, `length`                                                        |

`audio.cgi?action=postAudio` and plain RTP over the ONVIF RTSP backchannel were accepted
by the camera but never audible; the missing DHAV wrapper is the likely, untested, reason.

The web interface's talk button uses the same framing. Browsers only give microphone access
on `https://` pages, so over plain HTTP it will probably do nothing (untested).

Tried with the plugin's sender on the home LAN, 2026-12-09, a 440 Hz tone, listening
from a few metres:

- `AudioOutputVolume` 10, -20 dB or -6 dB: nothing, then very faint.
- Frames paced exactly in real time: the tone was interrupted. Sending four frames
  (320 ms) ahead of real time fixed it.
- Volume 30, -12 dB or -6 dB: clear but very quiet. Volume 50, -6 dB: good for a test.
- The home camera was left at volume 50 afterwards (it was 10 before).
- On the mast it will have to be louder than volume 50 at -6 dB; how much is still
  unknown.

The level inside the audio is limited (full scale is only 6 dB above -6 dB), so
loudness has to come from `AudioOutputVolume`, which the camera also uses for its own
warning sounds.

## Not useful or not available

- Tours, patterns, auto scan: not supported.
- Own auto-tracking: probably unusable (analytics reports no tracker and no PTZ link, and
  knows people and vehicles, not boats).
- Alarm inputs and outputs: none.
- Event stream (`eventManager.cgi?action=attach&codes=[All]&heartbeat=5`) connects; real
  events are untested because tamper, sound and motion detection are off.

## Before mounting

- NTP is off and the clock runs on UTC. ONVIF logins depend on the clock.
- The address comes from DHCP; reserve or fix one.
- Cloud (P2P), UPnP, DDNS, Telnet and SSH are off. Only an `admin` user exists.

## Settings changed from how the camera was found

| Setting                                | Was      | Now            |
| -------------------------------------- | -------- | -------------- |
| `LightingScheme[0][0..2].LightingMode` | `AIMode` | `InfraredMode` |
| `MotionDetect[0].Enable`               | `true`   | `false`        |
| `AudioOutputVolume[0]`                 | 80       | 10             |

Overlay tests also left hidden, blank text slots and `ShapType` / `FontColorType` entries
in `VideoWidget`.

## Recalibrating the PTZ drive

- The CGI interface has no command for it: `ptz.cgi?action=restart` answers `501 Not Implemented`.
- The camera's web page uses JSON-RPC: log in at `/RPC2_Login`, then call `ptz.factory.instance`
  (channel 0) and `ptz.restartPtz` ("PTZ Reboot") at `/RPC2`.
- The self-check takes about 40-60 s. The reply arrives only when it is over, the camera ends near
  pan 180, tilt 0, and the presets are unchanged.
- Its neighbour `ptz.reset` restores PTZ factory defaults. The plugin never calls it.
