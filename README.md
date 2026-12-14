# JobPilot

A Chrome extension that fills job applications from your profile and drafts written answers from your own story bank. You read every answer and click Submit yourself.

## What it does

1. **Reads the application form** on Greenhouse, Lever, Ashby and Workable pages (and on other https sites once you allow them), including forms embedded in a company's own careers page.
2. **Fills the fixed fields** from your profile: name, email, phone, links, current company, years of experience, notice period, work authorisation, relocation, education. Dropdowns, radio buttons and search-as-you-type boxes are matched to the right option ("3 years" picks "2-4 years").
3. **Attaches the right CV**: backend or full-stack, chosen from the job title and description. You can switch it in the panel.
4. **Drafts the written answers** ("Why us?", "Describe a hard problem", cover letters, and dropdown questions it can't answer from your profile) using the job description plus your stories and CV. The AI may use only facts you've given it.
5. **Asks when a fact is missing** (for example expected CTC). You answer once and it remembers.
6. **Logs each application** you submit. Export the log as CSV for your tracker.

It never clicks Submit, never ticks consent boxes, and leaves diversity questions (gender, ethnicity, disability and similar) to you.

## Install

1. Unzip this folder somewhere permanent.
2. In Chrome, open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked**, and choose the `jobpilot` folder.
3. Pin JobPilot from the puzzle-piece menu. Clicking its icon opens the side panel.

## Set up (5 minutes)

Click **Settings** in the panel.

1. **AI provider.** Pick one and paste a key, then click **Test the connection**.
   - **Google Gemini:** free key at aistudio.google.com. On the free tier Google may use your prompts to improve its products.
   - **Groq:** free key at console.groq.com/keys; runs open models such as Llama.
   - **Ollama:** runs on your own computer, nothing leaves it. Install Ollama, run `ollama pull llama3.1`, and start it with `OLLAMA_ORIGINS=chrome-extension://* ollama serve`.
   - **Demo:** no AI; placeholder answers so you can try the panel first.
   If a model name stops working, type a current one in the Model box (each provider lists its models on its site).
2. **CV files.** Upload your backend and full-stack PDFs.
3. **Profile.** Check every value. Add `currentCTC` and `expectedCTC` (for example "18 LPA").
4. **Story bank** and **CV text**: write your own (see "Your data" below), or paste them into Settings. Better stories make better answers.

## Your data

The repo ships with example data for a made-up candidate. To start with your own instead, create `data/personal/` with any of these files before you load the extension:

| File | What goes in it |
| --- | --- |
| `profile.json` | Same fields as `data/profile.example.json` |
| `stories.md` | Your story bank: short, true stories with real numbers |
| `cv_backend.txt`, `cv_fullstack.txt` | Plain text of each CV version |

`data/personal/` is listed in `.gitignore`, so your details never get committed. Anything you change later in Settings is stored in your browser only.

## Use it on an application

1. Open the job's **Apply** page and click the JobPilot icon.
2. **Scan this page.** Each field shows a badge: Profile, AI, CV, Needs you, Your choice or You tick.
3. **Fill my details** fills profile fields and attaches the CV.
4. **Draft answers** writes the AI answers into the panel. Read and edit each one.
5. **Insert all drafts** (or **Insert** on one field) puts them into the form.
6. Check the page, handle anything marked for you, and submit it yourself.
7. Click **I submitted it** to log the application.

## Files

| Path | What it is |
| --- | --- |
| `manifest.json` | Extension setup and permissions |
| `background.js` | Calls the AI provider and fetches job descriptions |
| `content/content.js` | Reads and fills forms on the page |
| `lib/fieldmatch.js` | Works out what each question asks and picks dropdown options |
| `lib/prompts.js` | The instructions given to the AI |
| `lib/llm.js` | Gemini, OpenAI-compatible (Groq, OpenRouter) and Ollama clients |
| `lib/jd.js` | Pulls the full job description from Greenhouse, Lever and Ashby |
| `sidepanel/` | The review panel |
| `options/` | Settings, profile, stories, CV files, application log |
| `data/` | Example profile, story bank and CV text; your own go in `data/personal/` |
| `tests/` | Mock Greenhouse- and Ashby-style forms and an end-to-end test |

## Run the tests

```
cd tests
npm install playwright
npx playwright install chromium
node e2e.js
```

## Known limits (next steps)

- Workday and LinkedIn Easy Apply are not supported yet. Workday forms span many pages, and LinkedIn's terms forbid automated applying.
- Upload fields that only accept drag-and-drop may not take the attached CV; upload it by hand there.
- A cover letter for an upload field is attached as a .txt file. Some companies prefer PDF.
- Your data lives in this browser only. Back up your profile and stories by copying them out of Settings.

## License

MIT. See `LICENSE`.
