## A smaller first download for the canvas

Opening a diagram downloads about 11 kB less (gzip): 359.8 kB instead of 370.6 kB, everything included.

- **Tidy up** and **Auto-layout** work out their layouts with code that now comes in the background, once the canvas is
  idle. If you press one before that, it runs as soon as the code arrives; Undo or an edit cancels it. If the download
  fails, a message offers **Retry**.
- The code that runs **Checks** comes with the first check. If it can't be downloaded, opening Checks tries again, and a
  message offers **Retry**.
- Component names and subtitles no longer download twice, and drawing code the app never used is gone.
