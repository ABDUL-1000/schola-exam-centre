# Schola Exam Centre

CBT exams on the school's own network when there's no internet. One school computer runs
this app; lab PCs open the exam in a browser; results go to Schola when the internet is back.

## How a school uses it

1. **Set up (needs internet once).** Install on one PC or laptop and sign in with the school's
   Schola email and password. Choose an **exam PIN**: it encrypts everything on this computer.
   The centre gets its own key, so this never signs the school out of the website.
2. **Get exams.** "Get exams from Schola" lists published, approved CBT exams. Download the
   ones you need; the class lists come with them.
3. **Print PIN slips.** Each student gets an exam number and a PIN (same for every exam here).
4. **Exam day (no internet).** Connect the centre and the lab PCs to the same router or switch.
   Lab PCs open the address shown at the top of the centre (e.g. `192.168.0.10:8080`).
   Open the exam when students are seated. The live view shows who's writing, answers so far,
   time left and who left the exam page; "+5 min" gives extra time.
5. **Sync.** When the centre has internet it uploads every submitted attempt by itself (every
   2 minutes), or press "Sync now". Schola marks each attempt again with its own answers and
   adds CA scores like an online CBT. The attempt's remark says it was written offline and how
   many times the student left the exam page.

## How it works

- `server/centre.ts`: exams, students, attempts, timer, marking, sync.
- `server/vault.ts`: all data in one file, AES-256-GCM with a key from the exam PIN (scrypt).
  Writes go to a temp file first, so a power cut can't corrupt it.
- `server/http.ts`: the web server on the school network. `/` and `/api` are for lab PCs;
  `/admin` only answers on the centre computer itself, with a secret the app window holds.
- `ui/src/student.tsx`: the exam page. Answers save to the centre every second or two and are
  kept in the browser too, so a network blink loses nothing. A student whose PC fails signs in
  on another and carries on.
- `ui/src/admin.tsx`: the invigilator window.
- `electron/main.ts`: the desktop app (asks before closing while students are writing).
- Times: the timer runs on the centre, not lab PCs. The centre learns Schola's time whenever it
  is online and corrects its own clock by that amount.

Schola side: `edumasterBackend/src/api/v1/services/exam-centre/` and routes `/exam-centre/*`
(register, exams, package, results) and `/school/exam-centres` (list, remove).

Not offline: exams with file-upload questions (they need the internet).

## Kiosk app (lab PCs)

Lab PCs can use a browser, or the **Schola Exam Kiosk** app (`../schola-exam-kiosk`), which
locks the PC to the exam page. The Live tab shows the **exit code** invigilators type on a lab
PC (Ctrl+Shift+F12) to close the kiosk, a "New code" button, and **Kiosk app only**: when
ticked, students can't sign in from a plain browser. Each student row says which they used.

- `GET /api/kiosk`: the school name and a salted hash of the exit code, so a kiosk can still let
  an invigilator out if the centre goes down.
- `POST /api/kiosk/exit {code}`: checks the exit code (same lock-out as wrong PINs).
- The kiosk adds `ScholaKiosk/` to its browser id; that's how sign-in tells the two apart.

## Develop

```bash
npm install
node node_modules/electron/install.js   # if npm skipped Electron's download
npm start                               # build and open the app
npm run serve                           # without Electron: prints the invigilator link
npm run dist                            # Windows installer in release/
```

## Release and auto-update

1. Bump `version` in package.json (e.g. 0.1.1). Installed centres only update to a higher version.
2. `npm run dist`. In `release/`: `schola-exam-centre-setup-<version>.exe`, its `.blockmap` and `latest.yml`.
3. Upload the .exe and .blockmap to `~/htdocs/schola-websites/installers/` (user `schola`), then `latest.yml` last.
4. Update size and sha256 in schola-websites `src/constants/downloads.ts` and deploy the website.

Installed centres check `https://schola.com.ng/installers/latest.yml` 30 s after opening and every 4 hours. The update downloads in the background. When nobody is writing, the invigilator is asked to restart now; otherwise it installs the next time the Exam Centre is closed. Downloaded exams and answers are kept (they live in AppData, not the program folder).
