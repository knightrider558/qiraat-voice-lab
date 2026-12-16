# Contributing

Thank you for wanting to help with Qiraat Voice Lab. Ideas, bug reports and fixes are all welcome.

## Reporting a problem or idea

Open an [issue](../../issues/new/choose) and pick **Bug report** or **Feature idea**. For bugs, please say which browser and device you used, and what you expected to happen. If you can, attach a screenshot. Please don't attach recordings of other people's voices.

## Working on the code

You need [Node.js](https://nodejs.org) 18 or newer.

```
npm install
npm run build        # bundles the app into dist/index.html
npm start            # serves it on http://localhost:8080
```

Before opening a pull request, please run:

```
npm run typecheck
npm test             # unit tests
npm run e2e          # end-to-end test in Chrome (build first)
```

A few things that keep the project what it is:

- **Everything stays on the device.** No new network calls, analytics or uploads.
- **Feedback only from evidence.** Insights must come from something measured in the recordings. If the app isn't sure, it should say so rather than guess.
- **Melody and timing only.** The app does not judge Tajweed, makharij, pronunciation or correctness, and it doesn't auto-classify maqam.
- **Plain language in the interface.** Technical names can appear, but last.
- **No real recitation audio in the repository.** Test fixtures are synthetic.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how the code fits together.
