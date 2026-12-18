# English Story Studio

A responsive, installable web app for planning and writing long-form English
stories with Gemini. It runs entirely in the browser: projects are stored in
the current browser's IndexedDB and can be backed up as JSON.

## Run locally

The app uses a service worker, which requires HTTPS or localhost. From this
directory, run:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>. You can also deploy the files to any static
HTTPS host, such as GitHub Pages.

## Use

1. Add a Gemini API key and choose a model. The key stays in this browser
   session and is not included in project backups.
2. Set up a story, then generate chapter outlines and English prose.
3. Manage continuity in the setting ledger. Export a JSON backup regularly.
4. Use the browser's print dialog to save a chapter or the full manuscript as
   PDF.

Projects are local to the browser and are not synced between devices. The app
does not provide account authentication or cloud storage. Avoid entering
sensitive data into prompts sent to Gemini.

## Install

Open the deployed HTTPS site in a supported browser and choose **Install app**
or **Add to Home Screen**. The app shell is cached for offline access; Gemini
generation requires an internet connection.
