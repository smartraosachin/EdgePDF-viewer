<div align="center">

# EdgePDF Reader

**A fast, distraction-free PDF reader built for comfortable, edge-to-edge full-screen reading on Windows laptops.**

[![Platform](https://img.shields.io/badge/platform-Windows-blue)](#download)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Latest Release](https://img.shields.io/badge/download-latest%20release-orange)](../../releases/latest)

[Download](#download) · [Features](#features) · [Getting Started](#getting-started) · [Keyboard Shortcuts](#keyboard-shortcuts) · [Contributing](CONTRIBUTING.md)

<!-- Add a screenshot at assets/screenshots/main.png, then remove the comment markers below.
![EdgePDF Reader](assets/screenshots/main.png)
-->

</div>

## Why EdgePDF Reader?

Conventional PDF viewers often leave wide sidebars, floating toolbars and wasted scrollbar space on widescreen displays. EdgePDF Reader is designed to turn the whole screen into reading space, without sacrificing clear typography or everyday productivity tools.

## Features

- **Edge-to-edge full-screen reading** — the PDF uses the full width of the display.
- **True borderless full screen** — no wasted borders around the document.
- **Instant full-screen activation** — use the toolbar button, double-click the PDF/viewport, press `F11`, or choose **Full Screen — Edge-to-Edge Width** from the View or right-click menu.
- **Distraction-free interface** — built for long, comfortable reading sessions on laptops.
- **Widescreen friendly** — designed to make proper use of modern laptop displays.
- **Auto-hiding controls** — move the pointer to the top edge for page jumping, zoom, search and exiting full screen.
- **Smart Margin Trimming (`M`)** — reduces large built-in white margins so scanned books and documents use more of the display.
- **High-quality rendering** — built with Electron and Mozilla PDF.js, with supersampled HiDPI rendering for crisp vector and scanned pages.
- **Fast navigation** — recent documents with last-read page, page thumbnails and PDF table-of-contents outline.
- **Everyday reading tools** — text selection, search, page rotation, multiple zoom modes and Night Paper Mode.

## Download

Download the latest Windows build from the [Releases](../../releases/latest) page.

## Getting Started

1. Download the latest release.
2. Install or extract the app, depending on the release package.
3. Open a PDF and start reading.
4. Press `F11` or double-click the document to enter edge-to-edge full-screen mode.

See [docs/getting-started.md](docs/getting-started.md) for more detail.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+O` | Open a PDF |
| `F11` / Double-click | Toggle full-screen mode |
| `Esc` | Exit full-screen mode |
| `Ctrl+B` | Toggle sidebar |
| `Ctrl+F` | Search in the document |
| `M` | Toggle Smart Margin Trimming |
| `R` | Rotate page clockwise |
| `Ctrl+=` / `Ctrl+-` | Zoom in / out |
| `Ctrl+I` | Toggle Night Paper Mode |

See [docs/keyboard-shortcuts.md](docs/keyboard-shortcuts.md) for the full list.

## Project Structure

```text
EdgePDF-viewer/
├── .github/              # Issue and pull request templates
├── assets/               # Icons and screenshots
├── docs/                 # User documentation
├── src/                  # Application source code
├── CHANGELOG.md
├── CODE_OF_CONDUCT.md
├── CONTRIBUTING.md
├── LICENSE
├── README.md
└── SECURITY.md
```

## Build from Source

EdgePDF Reader is built with **Electron** and **Mozilla PDF.js**.

### Prerequisites

- Windows
- Node.js and npm
- Git

### Run locally

```powershell
git clone https://github.com/smartraosachin/EdgePDF-viewer.git
cd EdgePDF-viewer
npm install
npm start
```

If the start script has a different name in `package.json`, use that script instead.

## Contributing

Bug reports, feature requests and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before contributing.

## Security

Please do not report security vulnerabilities in public issues. See [SECURITY.md](SECURITY.md).

## License

EdgePDF Reader is released under the [MIT License](LICENSE).
