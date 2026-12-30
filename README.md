# Hey Mohit

![Hey Mohit on a Mac desktop](docs/demo.jpg)

**[Watch the 45 second demo](docs/demo.mp4)** (real interface on a simulated desktop, with sample answers)

A voice assistant for your Mac. Say "Hey Mohit" at any time and a glowing orb appears over whatever you are doing. It listens, thinks with the ChatGPT or Claude plan you already have, answers aloud in American English, and can use your apps and files for you.

It uses Codex, which comes inside the ChatGPT Mac app, with the sign-in you already have there. If you also have a Claude plan and [Claude Code](https://code.claude.com), switch Claude on in Settings and choose which one goes first; the other takes over when the first runs out. It never uses API keys, and everything else runs free on your Mac.

> **Early and experimental.** It can click, type, send email and move files on your Mac. It asks before risky steps, but it can mishear you and make mistakes. Read [what it asks for](#what-it-can-do-on-your-mac) before you install it. This is a hobby project and is not connected to OpenAI, Anthropic or Apple.

## Install

You need macOS 14 or newer and [Node.js](https://nodejs.org) 20 or newer (`node -v` shows yours).

1. Download this repository (green **Code** button, **Download ZIP**) and unpack it to a folder you will keep, such as Documents.
2. Open the ChatGPT Mac app and check that you are signed in.
3. Open Terminal and start the installer. Change the first line if your folder is somewhere else:
   ```bash
   cd ~/Documents/hey-mohit-main
   node bin/jugaad.mjs start
   ```
4. Allow the microphone when asked.
5. In the Mohit window, press **Allow clicking and typing** and **Allow seeing apps**, and switch Mohit on in the two System Settings pages. Then press **Restart Mohit**.

The first start offers to learn your voice. That takes about 20 seconds, and after it Mohit answers only to you.

The first run downloads about 1.8 GB of speech models and app parts. The app goes into your Applications folder. After that, open **Mohit** from there or from Spotlight. It lives in the menu bar, not in the Dock.

The installer then tests what works. It opens Calculator and a test page in your browser, uses them for about half a minute and closes them, so leave the mouse alone meanwhile. Run `node bin/jugaad.mjs check` to repeat the test at any time.

Run step 3 again after changing any code. Your permissions stay, unless the app itself had to be rebuilt.

## Talking to it

| To | Do this |
|---|---|
| Wake it | Say "Hey Mohit", then your request in the same breath or after the sound |
| Wake it silently | Press Control + Option + Space |
| Follow up | Keep talking. It listens for 7 seconds after each answer |
| Interrupt | Say "stop", "wait" or "that's enough", press Esc, or click the orb. It turns itself down when it hears you |
| Answer its questions | If something is unclear it asks, waits, and carries on with your answer. Say it, click a choice, or type it in the chat window |
| Ask for several things | Just say the next one: "Hey Mohit, ...". Each request runs on its own, up to five at once with ChatGPT. Long ones say "On it", free the microphone, and tell you the result when nobody is talking |
| Change what is running | "Hey Mohit, make it two pages", "also add the price to the email". Words such as *also*, *actually*, *make it* go to the newest task; everything else is a new one |
| See or stop what is running | "What are you working on?", "stop the research", "stop everything", or the × next to each task |
| Dictate | Press Control + Option + D, or say "Hey Mohit, start dictation", and talk. The text is typed into the app in front. "Scratch that" removes the last sentence, "new paragraph" works too. It ends after a pause or with the same keys |
| Rewrite something | Select text and say "Hey Mohit, make this shorter" or "translate this to German" |
| Teach it a word | "When I say rack, I mean RAG", or Settings, **Words I use** |
| Finish | Say "thanks" or "that's all", or stay quiet |
| Send it away | Say "go away", "leave me alone" or "hide". It stops talking and disappears at once, and stays away for at least 30 seconds unless you call it. Tasks in the background go on and tell you their result later |
| Pause listening | Menu bar icon, then untick "Listen for Hey Mohit" |

Free commands, with no AI call: time, date, weather, sums, timers, reminders, volume, music, apps, windows, tabs, keys and web searches (see below), battery, disk space, dark mode, notes ("remember that I park on level 3") and "usage". Anything else goes to ChatGPT or Claude.

The first time it controls Reminders, Music or Spotify, macOS asks for permission.

## What it can do on your Mac

| Area | For example | Uses your plan |
|---|---|---|
| Apps | "Open Notes", "close Slack", "close all apps", "uninstall the Zoom app" | no |
| Windows and tabs | "Close this tab", "close the YouTube tab", "minimize this", "full screen" | no |
| Web | "Search flights to Delhi on Google", "go to github.com" | no |
| Keys | "Copy", "paste", "undo", "scroll down", "type hello there" | no |
| Files | "Find my lease and summarize it", "in budget.xlsx set B4 to 950", "make a Word file with these notes", "put the old version back" | yes |
| Your own documents | "How long is the notice period in my lease?", "what did I note about Acme?" Answers from your files, with the file and page | yes |
| Websites | "Find a table for two at eight on this page", "fill in this form with my address". Public pages open out of sight, several at once. Your accounts open in your own browser, signed in as you | yes |
| Research and email | "Research heat pumps, make a one-page PDF and email it to me" | yes |
| Print and convert | "Print my lease", "turn this Word file into a PDF" | yes |
| Clean up | "Find duplicate files", "free up space", "delete old installers". It shows what it found, asks once, and moves the copies to the Trash. One of each stays | no |
| Photos | "Rotate this photo left and crop it to 800 by 600". Colors and filters are done in Photos | yes |
| Downloads and uploads | "Download this PDF", "attach my CV to this email" | yes |
| Inside any app | "Make a note called Groceries", "crop this photo", "trim the first ten seconds of this video" | yes |

It reads, creates and edits text, code, Word and Excel files, reads and edits PowerPoint, reads PDFs and images, and makes PDFs. Other types are changed in their own app. The last 50 changes can be undone.

**Cheapest route first.** Files, printing and email are done directly, without opening an app. Apps are used when the job needs one, and the browser when it needs a website. Email goes through the Mail app if it is open and has your address, otherwise through Gmail in your browser. Email to yourself is sent without asking; anyone else needs your OK. Set your address under Settings, **My email**.

**New apps.** Mohit notices when an app is added or updated and reads its description, file types and commands. On first use it also learns the menus, and it saves short tips about what worked. This is kept in `~/.jugaad/apps`. Say "forget what you learned about Photoshop" to clear one. It uses an app's own menus and settings; it does not change the app's program code.

**When it asks first.** Moving things to the Trash, closing all apps, uploading, and pressing buttons such as Send, Delete or Post: say yes or no, or click. Buying, emptying the Trash, commands and unknown scripts, and using Terminal, Passwords or System Settings always need a click. It recognizes risky buttons by their name, so it can miss an unusual one: watch it when something matters. It never types passwords or card numbers, and it stays out of system and hidden folders.

Turn all of this off under Settings, **Control my Mac**.

## Screenshots, recordings and meeting notes

| Say | What happens |
|---|---|
| "Take a screenshot", "... of this window", "... of an area", "... to the clipboard" | Saved on your desktop, or copied |
| "Record my screen", "... with sound", "... for five minutes", "stop recording" | A video on your desktop. *With sound* adds your microphone and what the Mac plays; in a call it asks first |
| "Take a screenshot and email it to me" | Does both |
| "Take notes of this meeting" | Asks for your OK, then writes down what you and the others say |
| "Take notes of my next meeting" | Waits until your next call begins (Google Meet, Teams, Zoom), then asks. Mohit has to stay open |
| "Stop the meeting notes" | Writes a summary with decisions, to-dos and open questions, and the transcript, as a Word file in **Documents, Meeting notes** |

All of this is also in the menu bar. Notes stop by themselves when you leave the call. They work in English, German and about 20 other European languages, but not in Hindi, and the summary is in English. A transcript has mistakes, so check names and numbers.

**Ask first.** In Germany, recording or writing down a call in secret can be a crime (§ 201 StGB), and your company may have its own rules. Mohit asks every time whether everyone has agreed, and only a click counts. The sound is never saved. The text goes to ChatGPT for the summary. Mohit does not look into your calendar: it notices when a call starts.

**During calls** "Hey Mohit" is switched off, because people may say your name, and Mohit makes no sound. The menu bar then shows "Paused, call". Press Control + Option + Space instead. To change that, set `voice.pauseInCalls` to `false` in `~/.jugaad/config.json`.

## Several things at once

Research, files, email and web pages run side by side. The mouse, the keyboard and the window in front exist only once, so tasks that click in apps take turns, step by step, and something you ask for directly goes first. A task that waits for your OK does not hold up the others. Several AI tasks at once also use your ChatGPT plan faster.

Reading your files pauses while you talk or a task runs, and rests more on battery. The wake phrase is watched for by a very small network that was trained on many voices, most of them Indian. The large speech model only checks cases where the small one is unsure.

## Fast browsing

Say "turn on fast browsing" once, or press the button in Settings. It switches on **Allow JavaScript from Apple Events** in Chrome (menu View, Developer). Mohit can then read, fill and click pages directly and add files without a file window. It gets a short numbered list of what is on the page instead of the whole page, does several steps in one go, and hears back only what changed. Without it, Mohit still works by looking and clicking, only slower. Other apps that you allow to control Chrome could use the setting too, so turn it off again in the same menu if you do not want that.

## Search in your files

Mohit reads the documents in Documents, Desktop and Downloads (PDF, Word, Excel, PowerPoint, notes, web pages) and your earlier chats, and keeps a search index in `~/.jugaad/library.db`. New and changed files are added on their own. Files can be found by their words within minutes. Search by meaning is slower to prepare, so with many files that part runs while you are not using the Mac. It then looks for exact words and for meaning at once, so an English question finds a German contract. The search runs on this Mac; only the passages that match go to ChatGPT with your question. Files with names such as "passwords", hidden folders and program code are left out. Choose the folders or switch it off in Settings.

## Checking, fixing and updating itself

| Say | What happens |
|---|---|
| "Check yourself" | Tests everything for about half a minute and says what does not work |
| "Fix yourself" | Restarts its parts, repairs its settings, installs a waiting update and tests again. If something still fails, it offers to let ChatGPT correct the code |
| Nothing, or "update yourself" | Newer code in the folder it was installed from is tested and installed when Mohit is idle. Set `"auto": false` in `~/.jugaad/installed.json` to be asked instead |
| "Undo the update" | Goes back to the version before |

ChatGPT works on a copy, without internet or access to your files. You see the exact change and must click to accept it, and a change to the safety rules is pointed out. New code has to start and pass a test on its own before it replaces the old. Changes to the app itself still go through the installer.

## Make it yours

Menu bar icon, **Open chat**, then **Settings**:

- **Answer only to me.** Say "learn my voice", or choose **Voice training** in the menu bar. You say "Hey Mohit" five times and read two sentences. After that it answers only to you; others can only say "stop". It is a convenience, not a lock: a similar voice or a recording could pass.
- **Voice and speed.** Seven American voices. Press "Try" to hear one.
  The same training teaches it how you say the wake phrase. Everything stays in `~/.jugaad`.
- **Wake phrase.** Works best with a greeting and a name of five letters or more.
- **Start at login.**
- **Keep for myself.** The share of your limits it never touches.

## How it saves tokens

1. **Free first**, as listed above.
2. **Right-sized models.** Short questions go to a small model, hard ones to the strongest. Local rules decide, not another AI call.
3. **Short spoken answers** and small requests.
4. **Reserve.** The last 10% of your plan stays untouched. Say "use my reserve" to go on anyway.
5. **Pace.** When you are using your plan faster than it refills, it moves to lighter models, then to a free local model if Ollama or LM Studio is running.
6. **No surprise bills.** No new message starts beyond 95% of a limit. API key sign-ins and plans that report no limits are refused. One long answer can still finish slightly past a limit.

## Working in a folder

In the chat window, tick **Work in a folder** to let it read and change files. "Ask me every time" asks before commands and edits; harmless read-only commands may run without asking. You can say "no" aloud, but allowing always needs a click.

## Privacy

- **Microphone.** Wake phrase, speech recognition, voice ID and the speaking voice all run on this Mac. If its own voice is not ready in time, the voice built into macOS speaks. No sound leaves it. macOS shows its orange microphone dot while Mohit listens.
- **Questions.** The text of what you ask goes to OpenAI, or to Anthropic if you switched Claude on, except for free commands. When it uses an app or a file for you, the text and pictures it reads there go there too.
- **Permissions.** Mohit.app only starts the code in `~/.jugaad/code`, so updates keep your permissions. It also means that any program that can change that folder could use them.
- **Files.** Chats, notes, settings and your voice ID are in `~/.jugaad`. Codex also keeps its own session history.
- **Web pages** that need no sign-in open in Mohit's own hidden browser. It is signed in nowhere, loads no pictures or videos, cannot reach your home network, and forgets everything when Mohit quits.
- **Weather** sends the city name to Open-Meteo.

## If something is wrong

| Problem | Fix |
|---|---|
| Fast browsing cannot be switched on | If the menu item in Chrome is grey, your company probably manages Chrome. Public pages still work in the hidden browser |
| It is slow | Say "show the error log", and look at `~/.jugaad/app.log` for lines with "load": they show what used the processor |
| It never wakes | Check the menu bar icon. If it says the microphone is blocked, allow Mohit in System Settings, Privacy & Security, Microphone |
| It wakes but cannot answer | Run `node bin/jugaad.mjs status` to see your ChatGPT sign-in and limits |
| Something keeps failing | Say "fix yourself" |
| Something did not work in an app | Say "show the error log", or open `~/.jugaad/errors.log`. It lists failed steps, without the contents of your files or messages |
| Email is slow or fails in Gmail | Add your Gmail account to the Mail app and open it once. Mohit then sends in one step, without the browser |
| It cannot click, type or see | Run `node bin/jugaad.mjs check`. If a permission is on but does not work, remove Mohit from that list in System Settings and add it again |
| The app is missing | Run the installer again and look at `install.log` in this folder |
| Anything else | Look at `~/.jugaad/app.log` |
| Remove it | Quit Mohit, then run `node bin/jugaad.mjs uninstall` |

## Change it

| File | What it does |
|---|---|
| `web/orb.js`, `web/liquid.js` | The floating orb and its light |
| `web/voice.js` | Wake phrase, turn taking and speaking |
| `desktop/speech.cjs` | Speech recognition and voices |
| `desktop/voiceid.cjs` | Telling your voice from others |
| `desktop/main.mjs` | Menu bar, shortcuts and windows |
| `desktop/quiet.mjs` | The hidden browser |
| `src/meeting.mjs`, `desktop/meeting.mjs`, `desktop/scribe.cjs` | Meeting notes |
| `src/capture.mjs` | Screenshots and screen recordings |
| `src/brain.mjs`, `src/screen.mjs` | Running several requests, and taking turns with the screen |
| `src/instant.mjs` | Free commands. Add your own here |
| `src/control.mjs`, `src/docs.mjs` | Apps, tabs, files, and what needs your OK |
| `src/page.mjs` | Works inside web pages |
| `src/library.mjs`, `desktop/library.mjs` | Search in your files |
| `src/apps.mjs` | What it learns about apps |
| `src/repair.mjs` | Self-check, repair, updates and going back |
| `src/router.mjs` | Model choice and pacing |

`npm test` runs the tests with stand-in programs, so it uses none of your plan.

The search follows the design of [qmd](https://github.com/tobi/qmd), the page lists that of [agent-browser](https://github.com/vercel-labs/agent-browser) and Playwright MCP; the code is new. Dictation and the word list follow ideas from Wispr Flow and [Handy](https://github.com/cjpais/Handy). Meaning model: multilingual-e5-small (MIT). Screen control: [Peekaboo](https://github.com/openclaw/Peekaboo). Speech parts: [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), Supertonic and Kokoro voices, NVIDIA Parakeet and TitaNet, WeSpeaker, Silero VAD.

How it is built is described in [SETUP.md](SETUP.md). The idea came from [OpenUltron](https://github.com/codeWithNitish01/OpenUltron); the code is new and was written with Claude. The project folder is sometimes called "jugaad", its first name.

## License

The code is free to use under the [MIT License](LICENSE). The three small wake phrase models in `desktop/wake` (CC BY-NC-SA 4.0) and `desktop/voices.json` (CC BY-NC 4.0) are **for non-commercial use only**. Everything that others made is listed in [NOTICE.md](NOTICE.md).
