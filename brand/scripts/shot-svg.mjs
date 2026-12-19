// Screenshot a standalone SVG file at a given pixel size. Used to review mark
// concepts side by side without relying on file:// image loading inside HTML.
import { chromium } from '@playwright/test';

const [, , svgPath, out, widthArg, heightArg] = process.argv;
const width = Number(widthArg || 256);
const height = Number(heightArg || widthArg || 256);

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width, height },
  deviceScaleFactor: 1,
});
await page.goto(`file:///${svgPath.replace(/\\/g, '/')}`);
await page.screenshot({ path: out, omitBackground: false });
await browser.close();