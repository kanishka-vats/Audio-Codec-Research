# Recording quality

Aspiration is a burst of noise lasting tens of milliseconds. Noise suppression, gain control, echo cancellation, lossy codecs and resampling all can change it, so these are requirements.

| Requirement | How | Verified by |
|---|---|---|
| No browser processing | `getUserMedia` with the three flags `false`, mono, ideal 48 kHz (`recorder.ts`) | `track.getSettings()` stored per microphone opening; flags still on warn the speaker and flag session and clips |
| No compression | Raw PCM from an AudioWorklet (ScriptProcessor fallback, logged in `capture_method`) | test: the bundle contains no `MediaRecorder` |
| No silent resampling by us | Context rate is recorded as is and written to the WAV header | server parses every upload; `not_48k` |
| Browser resampling made visible | If the microphone rate differs from the context rate | `resampled` flag on clip and session |
| 16-bit mono WAV | `shared/wav.ts` | unit tests; server rejects other formats |
| Nothing cut off | 300 ms kept before Record and after Stop; auto-stop at 8 s | |
| Level | clipping: peak >= -0.5 dBFS; too quiet: peak < -30 dBFS; too short: < 1.0 s between the presses | unit tests; computed in the browser and again by the server |

A flagged take can still be kept, after confirming twice.

## Limits of what can be verified
- `getSettings()` reports what the browser says. Phone firmware can process the signal below the browser without reporting it.
- Some browsers do not report `sampleRate`; then resampling cannot be detected.
- `duration_ms` in the database includes the 600 ms of padding.
