# Admin guide

Sign in at `/admin` (or **Researcher sign in** on the key page). Each tab says what it is for; underlined text with ⓘ, and yellow warning chips, open a short explanation when tapped.

## First time
Stimuli > **Import from data/reading_orders.csv**.

## Speaker keys
On **Keys**: choose list, leave order on "next in rotation" (or pick one), set how many and a label (only you see it), then create.
- **Invite message…** opens a ready-to-send message (name, link, code, instructions; 7 lines). It opens by itself after you create a single key or a re-record key. Change the name or edit the text, then **Copy invite message**. The name starts as the label; notes are never included. Changing the name rewrites the text, so set it before other edits.
- **Copy link** and **Copy key** copy just those.
- A key resumes an unfinished session on any device. It cannot be used again once completed.
- **Revoke** stops a key at once; **Un-revoke** restores it.
- Label and notes save when you leave the field.

Participants can also open **Pilot test** in the home page's navbar (`/pilot`) and type their key there.

## Monitoring
The table shows status, progress, last activity and warnings ("processing on", "not 48 kHz", "resampled by browser", flagged clips).

**Active now** means the person logged in or saved something in the last 5 minutes and has not finished. "Not started" with a time means they opened the link but have not agreed to the consent form. Reload the page to update; there are no push notifications.

"Resampled by browser" means the microphone runs at another rate (often 44.1 kHz) than the recording. Ask the speaker to try another device if this matters for analysis.

## Reviewing
**Sessions** lists everyone; click **Review <name> →** to open one for consent answers, background and each clip with waveform, player, duration, peak, flags and take count. Set a clip to ok / flagged / rejected and add a note. Audio links last 5 minutes: reload the page if a player stops working.

## Exporting (Overview page)
- **Export clip details (CSV)**: one official clip per person and sentence: the newest take that is not rejected, across the original and re-record sessions.
- **Export consent, background and devices (CSV)**: consent with timestamps, background, browser settings.
- **Download all completed audio (ZIP)**: all completed sessions, including superseded takes; its `clips.csv` says which are official. A single session's ZIP is on its page.
- If a large zip fails: `bun run scripts/download_all.ts clips.csv downloads` (skips files already downloaded). It fetches the clips listed in the CSV.

## Listening test
1. **Listening** > Import: choose the manifest CSV and all its WAV files (format in [data-model](data-model.md)). Files upload one at a time; each must be under 4.5 MB. Convert every condition to the same sample rate and bit depth, or file format could give the condition away; the import warns if they differ.
2. **New listener**: pick the block, and if this friend also recorded, pick who they are. The site refuses a block containing their own voice.
3. Copy the invite message shown under the form (also available on **Keys**).
4. **Export responses (CSV)** includes condition and correct answer. Keep it away from listeners.

## Re-recording
**Re-record…** on a speaker key (flagged and rejected clips are already ticked), adjust the ticks, click **Create re-record link**. Send the new invite message. The speaker gives consent again, does the mic check and room sound, then reads only those sentences.
