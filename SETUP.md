# How Mohit works

How the assistant is built, installed and configured. Read it before you change something.

For everyday use (what you can say, settings, fixes), see `README.md`.

## Contents

1. [What it is](#1-what-it-is)
2. [What you need](#2-what-you-need)
3. [Install it step by step](#3-install-it-step-by-step)
4. [What the installer does](#4-what-the-installer-does)
5. [Where everything is](#5-where-everything-is)
6. [How the parts fit together](#6-how-the-parts-fit-together)
7. [How "Hey Mohit" works](#7-how-hey-mohit-works)
8. [How it uses the ChatGPT plan](#8-how-it-uses-the-chatgpt-plan)
9. [How it controls the Mac](#9-how-it-controls-the-mac)
10. [File search, meeting notes and recordings](#10-file-search-meeting-notes-and-recordings)
11. [Safety and privacy](#11-safety-and-privacy)
12. [Settings](#12-settings)
13. [Updates, repair and removal](#13-updates-repair-and-removal)
14. [Known limits](#14-known-limits)
15. [Changing the code](#15-changing-the-code)

## 1. What it is

Mohit is a voice assistant that lives in the menu bar. You say "Hey Mohit", a glowing orb appears, and it answers aloud or does something on the Mac. The idea came from [OpenUltron](https://github.com/codeWithNitish01/OpenUltron), but the code is new.

- **Thinking** is done by ChatGPT, through your existing ChatGPT plan. There is no API key and no extra bill.
- **Hearing and speaking** happen on this Mac. No sound is sent anywhere.
- **Simple commands** such as opening apps, timers and volume run on the Mac and use none of your plan.

The project folder and some file names say "jugaad". That was the first name. The app is called Mohit.

## 2. What you need

- A Mac with Apple silicon and macOS 14 or newer
- [Node.js](https://nodejs.org) 20 or newer
- The ChatGPT Mac app, signed in with a plan that includes Codex
- About 2.5 GB of free space: 1.9 GB for speech models, the rest for app parts and the search index

Codex, the program Mohit talks to, comes inside the ChatGPT Mac app. You do not install it separately.

## 3. Install it step by step

These steps work for a reinstall and for a new Mac.

1. Install [Node.js](https://nodejs.org). Check it in Terminal with `node -v`.
2. Install the ChatGPT Mac app, open it and sign in.
3. Download this repository and put the folder somewhere it can stay, such as Documents.
4. Open Terminal and run the installer:

   ```bash
   cd path/to/hey-mohit
   node bin/jugaad.mjs start
   ```

5. Wait for the download: about 1.5 GB of speech models and 200 MB of app parts. This happens once.
6. Press **Allow** when macOS asks for the microphone.
7. In the Mohit window, press **Allow clicking and typing** and **Allow seeing apps**. Switch Mohit on in both System Settings pages.
8. Press **Restart Mohit**.
9. Leave the mouse alone for half a minute while it tests itself. Calculator and a test page open and close.
10. Say "Hey Mohit, what time is it?"

### Permissions it uses

| Permission | Why | When macOS asks |
|---|---|---|
| Microphone | To hear you | First start |
| Accessibility | To click, type and manage windows | Button in the Mohit window |
| Screen and System Audio Recording | To see what is in an app, record the screen, and hear calls for meeting notes | Button in the Mohit window |
| Documents, Desktop, Downloads | To find and search your files | First file search |
| Automation | To control apps such as Chrome, Reminders and Music | First use of each app |

### Recommended after installing

1. **Teach it your voice.** Say "learn my voice" or choose **Voice training** in the menu bar. You say "Hey Mohit" five times and read two sentences. After that it answers only to you.
2. **Add your email account to the Mail app.** Mohit can then send email in one step. Without it, it works through Gmail in the browser, which is slower.
3. **Turn on "Start at login"** in Settings, if you want it always there.

## 4. What the installer does

`Start Mohit.command` finds Node.js and runs `bin/jugaad.mjs start`, which runs `desktop/install.mjs`. In order:

1. Checks the macOS version and creates `~/.jugaad`.
2. Downloads the speech models that are missing and compares each with a known checksum. A damaged file is thrown away and tried again, up to three times.
3. Installs the app parts with `npm` into `~/.jugaad/runtime`.
4. Copies the code to `~/.jugaad/code`.
5. Builds `Mohit.app`, signs it for this Mac and puts it in Applications. This only happens when the app itself changed.
6. Opens Mohit, runs the self-test and writes everything to `install.log`.

### Why the app is split in two

macOS ties permissions to the exact app. Rebuilding the app loses them. So `Mohit.app` contains only a tiny starter, and the real code is in `~/.jugaad/code`. The code can then be updated without asking for permissions again.

A rebuild, and new permissions, are needed only when one of these changes: the Electron version, the packaging tool version, the permission texts, `desktop/shell.mjs` or the icon.

### Speech and search models

| Model | Job | Download |
|---|---|---|
| Silero VAD | Notices that someone is speaking | 1 MB |
| openWakeWord features and `mohit.onnx` | Listen for the wake phrase. Part of the code, in `desktop/wake` | 3 MB |
| sherpa-onnx KWS Zipformer | Backup for the wake phrase | 17 MB |
| NVIDIA Parakeet TDT 0.6B v2 | Turns your speech into text (English) | 482 MB |
| NVIDIA Parakeet TDT 0.6B v3 | Writes down meetings (German, English and other European languages) | 488 MB |
| Supertonic 2 | Speaks | 84 MB |
| Kokoro v1.0 | Speaks if the first one does not work | 350 MB |
| NVIDIA TitaNet small and WeSpeaker ResNet34 | Tell your voice from others, after you trained it | 67 MB |
| multilingual-e5-small | Searches your files by meaning | 136 MB |

### App parts

| Part | Version | Job |
|---|---|---|
| Electron | 45.8.2 | The Mac app |
| sherpa-onnx-node | 1.13.8 | Runs the speech models |
| onnxruntime-node | 1.31.1 | Runs the file search model |
| @huggingface/tokenizers | 0.3.0 | Prepares text for the file search model |
| Peekaboo | 4.11.1 | Sees windows, clicks and types |
| @electron/packager | 18.4.4 | Builds the app |

The versions are fixed, so a reinstall gives the same result. The rest of the code uses only what comes with Node.js.

## 5. Where everything is

| Place | What is in it |
|---|---|
| The folder you downloaded | The source. Changes and updates start here |
| `/Applications/Mohit.app` | The starter that holds the permissions |
| `~/.jugaad` | Everything the app uses and saves |

Inside `~/.jugaad` (hidden folder; in Finder press Shift + Command + G and type the path):

| File or folder | What it is |
|---|---|
| `code`, `code.before` | The running code, and the version before it |
| `models`, `runtime` | Speech models and app parts |
| `config.json` | Settings |
| `chats` | Earlier chats |
| `memory.md` | Notes you asked it to remember (created on first use) |
| `library.db` | Search index of your files |
| `apps` | What it learned about each app |
| `undo`, `undo.json` | Earlier versions of files it changed, up to 50 changes |
| `wake-voice`, `wake-line.json`, `wake-own.json` | Your five recordings of "Hey Mohit" and what it learned from them (created when you teach it) |
| `voice-id.json` | Your voice ID (created when you use the voice training) |
| `app.log`, `errors.log` | What happened and what failed |
| `ledger.jsonl`, `usage.json` | Tokens used per answer, and your plan limits |
| `token` | The key that protects the local server. Do not share it |

## 6. How the parts fit together

```text
   You speak
       |
       v
 +-----------+   sound    +-----------------------------+
 |    Orb    | ---------> | Speech engine               |
 | (on top)  | <--------- | wake phrase, text, voice    |
 +-----------+ text/voice +-----------------------------+
       |
       | your request as text
       v
 +------------------------------------------------------+
 | Brain (local server, this Mac only)                  |
 |                                                      |
 |  1. Simple command?  --> done at once, free          |
 |  2. Anything else    --> picks a model, asks ChatGPT |
 +------------------------------------------------------+
       |                              ^
       v                              | tool calls
 +-------------------+   plan   +-------------------+
 | Codex (ChatGPT    | -------> | ChatGPT, online   |
 | app, your sign-in)| <------- |                   |
 +-------------------+          +-------------------+
       |
       v
 +------------------------------------------------------+
 | Mac control: apps, tabs, web, files, mail, screen    |
 +------------------------------------------------------+
```

Several parts run as separate processes, so heavy work in one does not freeze the others: the app, the speech engine, the file indexer, the meeting writer, Codex and Peekaboo.

**Several requests at once.** Up to five ChatGPT requests run at the same time. The mouse, keyboard and front window exist only once, so tasks that click take turns.

## 7. How "Hey Mohit" works

1. **Is someone speaking?** Silero checks the microphone all the time. It needs almost no power.
2. **Is it "Hey Mohit"?** A small network judges the sound itself, 12 times a second while someone speaks. It was trained for this app on computer-made voices, more than half of them Indian, with noise, echo and distance added. How a speech model would spell the name does not matter.
3. **Is it unsure?** Then the large speech model reads the last words, and they must look a little like the name.
4. **What is the request?** The words after the wake phrase. If they were a little unclear, ChatGPT is told so and works out what was meant. If they made no sense, Mohit asks you to repeat them and sends nothing.
5. **Optional:** with "Answer only to me" on, the voice is compared with yours.

It then listens until you stop talking, and for 7 more seconds after each answer.

Say "go away" to silence and hide it at once. It stays away for at least 30 seconds unless you call it. Tasks in the background go on.

"Hey Mohit" is switched off during calls, because people may say your name. Use Control + Option + Space then.

### Measured results

Tested with 114 recordings of computer-made Indian and other voices that the network had never heard, in three conditions:

| Situation | Heard |
|---|---|
| Normal room | 113 of 114 |
| Background noise | 112 of 114 |
| Far from the Mac | 95 of 114 |

In 2.6 hours of real recorded speech and 40 minutes of background noise it never woke by mistake. A call must pass two checks: the network, and the words the speech model writes for it.

Real voices can still differ, so teach it yours.

## 8. How it uses the ChatGPT plan

Mohit starts the official Codex program with your ChatGPT sign-in. It never sees your password.

**What costs nothing:** time, weather, sums, timers, reminders, volume, music, opening and closing apps, windows, tabs, keys, web searches, notes, screenshots.

**What uses the plan:** everything else. Rules on the Mac choose the model, without an extra AI call:

| Kind of request | Model |
|---|---|
| Short question | Small |
| Everyday question, or doing something on the Mac | Standard |
| Analysis, planning, debugging | Strongest |

The model names are read from ChatGPT's current list, so it keeps working when OpenAI renames them.

**Limits**

- 10% of each limit is kept for your own ChatGPT use. You can change this.
- No new request starts beyond 95% of a limit.
- When the plan is being used too fast, it moves to lighter models.
- API key sign-ins, and plans that report no limits, are refused, because they could be billed per use.
- API keys on this Mac are hidden from Codex.

The code can also use Claude or a free local model (Ollama, LM Studio). Claude is switched off until you turn it on in Settings, and it needs the `claude` program signed in to your plan. A local model is used only if one is running and the plan is tight.

## 9. How it controls the Mac

ChatGPT cannot touch the Mac directly. It asks Mohit to use one of these tools, and Mohit checks each request:

| Tool | What it does |
|---|---|
| `quick` | Volume, music, timers, reminders, weather |
| `app` | Opens, closes and lists apps, and learns how an app works |
| `tabs` | Browser tabs |
| `web` | Reads and uses web pages |
| `files` | Finds, reads, creates and edits files |
| `library` | Searches your documents |
| `mail` | Sends email, with attachments |
| `selection` | Reads or replaces selected text |
| `see`, `act` | Looks at an app, then clicks and types in it |
| `capture` | Screenshots, screen recordings, meeting notes |
| `ask` | Asks you a question and waits |
| `script` | Last resort. You see the code first |

It always takes the shortest route: a file is changed directly, not by opening an app and clicking.

Public web pages open in a hidden browser that is signed in nowhere. Your own accounts open in your normal browser.

## 10. File search, meeting notes and recordings

**File search** covers Documents, Desktop and Downloads. It reads PDF, Word, Excel, PowerPoint, text and web files, and keeps an index on this Mac. Words are searchable within minutes. Search by meaning is prepared while you are away from the Mac. Files with names such as "password" or "secret" are skipped.

**Meeting notes** turn a call into text on this Mac, then ChatGPT writes a summary with decisions and to-dos. The result is a Word file in `Documents/Meeting notes`. The sound is never saved. It asks every time whether everyone has agreed, because secretly recording a call can be a crime in Germany (§ 201 StGB).

**Screen recordings and screenshots** are saved on the desktop.

## 11. Safety and privacy

### What needs your OK

| Action | How you confirm |
|---|---|
| Moving files to the Trash, closing all apps, uploading, Send, Post or Delete buttons, email to other people | Say yes, or click |
| Buying, emptying the Trash, commands, unknown scripts, Terminal, Passwords, System Settings, meeting notes, recording a call with sound | Click only |
| Email to yourself, opening apps, reading files | No question |

It never types passwords or card numbers. It recognizes risky buttons by their name, so it can miss an unusual one. Watch it when something matters.

### What leaves the Mac

| Stays here | Goes to OpenAI | Goes elsewhere |
|---|---|---|
| All sound, voice ID, file index, chats, settings | The text of your requests, and the text or pictures needed to do them | City name to Open-Meteo for weather. Web pages you ask for |

### How the local server is protected

The server listens only on this Mac (`127.0.0.1`, port 4477). It needs a secret key, refuses requests from other websites, and gives Codex a separate key that only works for the tools.

**One thing to know:** the app runs the code in `~/.jugaad/code` with its permissions. A program that can change that folder could use them too.

## 12. Settings

Menu bar icon, **Open chat**, **Settings**. They are saved in `~/.jugaad/config.json`.

| Setting | Starts as |
|---|---|
| Wake phrase | Hey Mohit |
| Voice and speed | Heart, normal |
| Always listen | On |
| Answer only to me | Off |
| Control my Mac | On, ask before risky steps |
| Keep for myself | 10% |
| Folders to search | Documents, Desktop, Downloads |
| Home city | Berlin |
| Fast browsing | Off |

**Only in the file:** `voice.pauseInCalls` (`true`). Set it to `false` to keep "Hey Mohit" on during calls.

**Shortcuts:** Control + Option + Space to talk, Control + Option + D to dictate, Esc to stop.

## 13. Updates, repair and removal

| Say, or run in Terminal from that folder | What happens |
|---|---|
| Nothing, or "Update yourself" | When Mohit is idle it tests the code in the folder you installed from, installs it and restarts |
| "Undo the update" | Goes back one version |
| "Check yourself" or `node bin/jugaad.mjs check` | Tests every ability |
| "Fix yourself" | Restarts parts, repairs settings and tests. If needed, offers to let ChatGPT correct the code. You see the change and must click |
| "Show the error log" | Shows what failed |
| `node bin/jugaad.mjs status` | Shows the ChatGPT sign-in and limits |
| `node bin/jugaad.mjs start` | Runs the installer again |
| `node bin/jugaad.mjs uninstall` | Removes the app, models and search index. Quit Mohit first |

Uninstalling keeps chats, notes and settings. Delete `~/.jugaad` to remove those as well.

**Moving to another Mac:** copy the `jugaad` folder and follow [section 3](#3-install-it-step-by-step). To take chats and settings along, also copy `chats`, `config.json` and `memory.md` from `~/.jugaad`.

## 14. Known limits

- It understands spoken requests in English only. Meeting notes do not work in Hindi.
- Speech recognition makes mistakes, more so with strong accents, distance and names. Add names under **Words I use**.
- Fast browsing cannot be switched on where a company manages Chrome. Web pages still work, only slower.
- Screen recording, meeting notes and Gmail attachments have been tested less than the rest.
- It was built and used on one MacBook Air (M2, 8 GB). Reports from other Macs are welcome.

## 15. Changing the code

Plain JavaScript, with no build step. Edit in the folder you installed from, run the tests, then say "update yourself".

```bash
cd path/to/hey-mohit
npm test
```

The tests use stand-ins for ChatGPT and the Mac, so they cost nothing and change nothing.

| To change | Look in |
|---|---|
| Free commands | `src/instant.mjs` |
| Wake phrase and conversation | `web/voice.js` |
| Speech models and voices | `desktop/speech.cjs` |
| Which model is used | `src/router.mjs` |
| How requests are handled | `src/brain.mjs` |
| Mac control, and what needs your OK | `src/control.mjs` |
| Email | `src/mail.mjs` |
| File types | `src/docs.mjs` |
| File search | `src/library.mjs`, `desktop/library.mjs` |
| Connection to ChatGPT | `src/providers/codex.mjs` |
| Local server | `src/server.mjs` |
| Orb | `web/orb.js`, `web/liquid.js` |
| Chat window and settings | `web/app.js`, `web/index.html` |
| Menu bar and shortcuts | `desktop/main.mjs` |
| Installer | `desktop/install.mjs` |
| Default settings | `src/config.mjs` |
