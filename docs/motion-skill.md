# Motion skill: plan the shots, then direct

This file is a skill. An agent reads it before it makes any video or site motion.
The agent does not start from one long prompt. One long prompt makes a clip that looks good for
three seconds. Then the shots have no plan and the clip falls apart.

The rule: plan every shot on paper first. Cut on the beat. Then build each shot from the plan.

---

## 1. How to use this file

1. Read this whole file.
2. Pick the track and find its speed (BPM). Mark the cut points with the beat grid in section 3.
3. Fill in the shot list in section 2. One row = one shot. Give every row a number.
4. Check the plan. Read the rows back to back. Ask: does each cut land on a sound or a word?
5. Build the scenes one row at a time. Each scene comes from its row, not from a new prompt.
6. Before you render, run the per-shot checklist in section 4 on every shot. Fix what fails.
7. Render the full video. Do not render single shots and stick them together out of order.

The shot list is the plan. The prompt only builds one row at a time.

---

## 2. Shot list template

Copy this table for every new video. Keep the column names. Keep one line per shot.

| Shot | What the viewer sees | Camera move | One light source | Length (beats) | Cut lands on |
|------|----------------------|-------------|------------------|----------------|--------------|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |

What each column means:

- **Shot**: a number, from 1. Use the same number in the file name of the scene.
- **What the viewer sees**: one sentence, plain English. Name the subject and the place.
  Say what changes from the last shot. Example: "The train comes out of the tunnel into grey rain."
- **Camera move**: one move only. Say how it moves, how far and how long.
  Example: "Push in slow, 2 beats." "Hold still." "Follow the train left to right."
- **One light source**: one light, named. Say where it sits and what it lights.
  Example: "Headlight from the front, low." "Window light from the left." Do not add a second light.
- **Length (beats)**: the length of the shot in beats, not seconds. Use the beat grid.
- **Cut lands on**: the sound or the word at the cut. Example: "Kick drum." "The word 'gone'."
  If the cut lands on nothing, move the cut or drop the shot.

Add these two fields under the table when the shot needs them:

- **Follow-through**: what keeps moving after the main action stops. One line per shot.
- **Anticipation**: the small move before the main action starts. One line per shot.

---

## 3. Beat grid

Use the track to place the cuts. Do not guess the timing by eye.

Three words you need:

- **BPM**: the speed of the track. It means beats per minute. A track at 120 BPM has 120 beats in
  one minute.
- **Beat length**: the time of one beat, in seconds. Beat length = 60 ÷ BPM.
- **Bar**: a group of 4 beats. The first beat of the bar is the **downbeat**. Cuts feel best on a
  downbeat. A cut on a downbeat reads as a cut on purpose.

Steps:

1. Find the BPM of the track. Most music tools show it. If you must count, count the kick drums in
   15 seconds and multiply by 4.
2. Get the beat length: 60 ÷ BPM. At 120 BPM that is 0.5 seconds per beat.
3. Get the bar length: 4 × beat length. At 120 BPM that is 2 seconds per bar.
4. Get the number of beats in the video: length in seconds ÷ beat length.
5. Put the cuts on downbeats first. Only cut between downbeats if the shot is short, and then cut on
   the beat, never between beats.
6. Write the cut time in the shot list as a beat count. Then check the total beats against the video
   length. The totals must match.

The last shot can be shorter than a full bar. Hold it. Let the eye rest before the loop.

### Worked example: 15 second reel

Track: 120 BPM. Beat = 0.5 s. Bar = 2 s. Total = 15 s ÷ 0.5 = 30 beats.

30 beats = 7 bars (28 beats) + 2 beats left over.

Plan: 7 shots of 4 beats, then 1 short close of 2 beats.

| Shot | Start beat | Start time | Length | End time | Cut on |
|------|-----------|------------|--------|----------|--------|
| 1 | 0 | 0.0 s | 4 | 2.0 s | Downbeat, first kick |
| 2 | 4 | 2.0 s | 4 | 4.0 s | Downbeat |
| 3 | 8 | 4.0 s | 4 | 6.0 s | Downbeat |
| 4 | 12 | 6.0 s | 4 | 8.0 s | Downbeat |
| 5 | 16 | 8.0 s | 4 | 10.0 s | Downbeat |
| 6 | 20 | 10.0 s | 4 | 12.0 s | Downbeat |
| 7 | 24 | 12.0 s | 4 | 14.0 s | Downbeat |
| 8 | 28 | 14.0 s | 2 | 15.0 s | Last hit, then hold |

Check: 7 × 4 + 2 = 30 beats. 30 × 0.5 = 15 s. The plan fits the video.

Note: shot 8 is short on purpose. Short close, then the loop restarts on the next downbeat.

### Worked example: 30 second reel

Track: 120 BPM. Beat = 0.5 s. Bar = 2 s. Total = 30 s ÷ 0.5 = 60 beats.

60 beats = 15 bars. Use 8-beat shots (2 bars each) so the eye can settle.

Plan: 7 shots of 8 beats, then 1 close of 4 beats.

| Shot | Start beat | Start time | Length | End time | Cut on |
|------|-----------|------------|--------|----------|--------|
| 1 | 0 | 0.0 s | 8 | 4.0 s | Downbeat, first kick |
| 2 | 8 | 4.0 s | 8 | 8.0 s | Downbeat |
| 3 | 16 | 8.0 s | 8 | 12.0 s | Downbeat |
| 4 | 24 | 12.0 s | 8 | 16.0 s | Downbeat, the music opens up |
| 5 | 32 | 16.0 s | 8 | 20.0 s | Downbeat |
| 6 | 40 | 20.0 s | 8 | 24.0 s | Downbeat |
| 7 | 48 | 24.0 s | 8 | 28.0 s | Downbeat |
| 8 | 56 | 28.0 s | 4 | 30.0 s | Last hit, then hold |

Check: 7 × 8 + 4 = 60 beats. 60 × 0.5 = 30 s. The plan fits the video.

A long reel still cuts on the beat. The shots are longer, but the cut times are not free.

### If the track is at another speed

Beat length = 60 ÷ BPM. Then beats = seconds ÷ beat length.

- 90 BPM: beat = 0.67 s, bar = 2.67 s. A 15 s reel = 22.5 beats. Use 22 beats and hold the last
  half beat, or pick a shot length that divides 22: 2 shots of 4 and 7 shots of 2.
- 140 BPM: beat = 0.43 s, bar = 1.71 s. A 15 s reel = 35 beats. Use 8 shots of 4 beats (32) and
  add a 3 beat hold at the end.

Do the sum. Write the numbers down. Do not eyeball it.

---

## 4. Per-shot checklist

Run this on every shot before it renders. A shot that fails one line does not render.

**One focal light**
- [ ] The shot has one light that is the brightest thing.
- [ ] The light has a place. I can say where it sits: front, left, right, above, behind.
- [ ] The light does one job: it shows the subject, or it hides the subject. Not both.
- [ ] No second light fights the focal light. Fill and bounce stay dim.
- [ ] Shadows fall in one direction.

**Eased motion with anticipation and follow-through**
- [ ] Nothing starts at full speed. The move eases in.
- [ ] Nothing stops dead. The move eases out.
- [ ] There is a small move before the main move. That is the anticipation.
- [ ] There is a small move after the main move. That is the follow-through.
- [ ] The camera does one move. It does not do two moves at once.
- [ ] The move has a stated length in beats, and it fits inside the shot.

**No element moves off the beat**
- [ ] Every cut is on a beat. Most cuts are on a downbeat.
- [ ] Every big action, hit or word lands on a beat.
- [ ] No slow drift crosses a cut. Motion that starts late or ends late is off the beat.
- [ ] The sound at the cut matches the picture change. Picture first, sound on the same beat.
- [ ] The beat totals in the shot list equal the length of the video.

**Plain-English scene direction**
- [ ] The row says what the viewer sees in one sentence, with no unclear words.
- [ ] The row names the subject, the place and the change from the last shot.
- [ ] The row says the camera move, the light and the beat length.
- [ ] I can read the row to a person and they can draw it.
- [ ] The scene I built shows exactly what the row says. Nothing extra, nothing missing.

If a line fails, fix the row first. Then fix the scene. Do not fix the scene and leave the row wrong.

---

## 5. What a bad plan looks like

- Cuts land "when it feels right". There is no beat count.
- Two lights, both bright. The eye has no place to rest.
- The camera pushes in, pans and tilts in the same shot.
- Motion starts and stops like a switch.
- The prompt is one long paragraph and the shots are not written down.
- The last shot is cut off before the hold. The loop jumps.

If you see any of these, stop. Go back to section 2 and write the rows again.
