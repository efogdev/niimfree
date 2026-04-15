# NiimFree

> [!CAUTION]
> This project is vibe-coded (under supervision). It works, but the code was written quickly and contain rough edges. Use at your own risk. I personally use this for printing my own labels.

A minimal browser-based label printer UI for some Niimbot thermal printers (B1, B1 Pro, N1).

**Deployed here:** https://efog.tech/niimfree

## Features

- Connect to Niimbot printers over Web Bluetooth
- Print HTML files or images (PNG, JPEG, GIF, BMP, WebP, SVG)
- Adjustable density, threshold, rotation, copies, and image scaling/alignment
- Single-file build — no server required

## Usage

Requires Chrome or Edge served from `localhost` or HTTPS (Web Bluetooth restriction).

1. Open https://efog.tech/niimfree
2. Select your printer model
3. Click **Connect to printer** and pair via Bluetooth
4. Load an `.html` or image file
5. Adjust settings and click **Print**

## Development

```bash
npm install
npm run dev     # dev server
npm run build   # production build (single HTML file in dist/)
```

## Credits

Protocol and reverse-engineering work from:

- [MultiMote/niimblue](https://github.com/MultiMote/niimblue)
- [AndBondStyle/niimprint](https://github.com/AndBondStyle/niimprint)
