const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
import { mkdir } from "node:fs/promises";

const baseURL = process.env.SMOKE_BASE_URL || "http://127.0.0.1:8080";
const outputDir = "artifacts/browser-modal-smoke";
await mkdir(outputDir, { recursive: true });

const browserInstance = await chromium.launch({ headless: true });
const failures = [];

async function check(condition, message) {
    if (!condition) throw new Error(message);
}

async function assertCloseAnchored(page, panelSelector, closeSelector, label) {
    const metrics = await page.evaluate(({ panelSelector, closeSelector }) => {
        const panel = document.querySelector(panelSelector);
        const close = document.querySelector(closeSelector);
        const p = panel.getBoundingClientRect();
        const c = close.getBoundingClientRect();
        return {
            panel: { top: p.top, right: p.right },
            close: { top: c.top, right: c.right },
            scrollTop: panel.scrollTop,
            scrollHeight: panel.scrollHeight,
            clientHeight: panel.clientHeight,
            position: getComputedStyle(close).position,
        };
    }, { panelSelector, closeSelector });
    await check(metrics.scrollHeight > metrics.clientHeight, label + ": modal content did not overflow");
    await check(metrics.scrollTop > 0, label + ": modal did not scroll");
    await check(metrics.close.right <= metrics.panel.right + 1, label + ": close button exceeds panel right edge");
    await check(metrics.close.right >= metrics.panel.right - 72, label + ": close button is not near panel right edge");
    await check(metrics.close.top >= metrics.panel.top - 1, label + ": close button moved above panel");
    await check(metrics.close.top <= metrics.panel.top + 72, label + ": close button is not pinned near panel top");
    await check(metrics.position === "sticky", label + ": close button is not sticky within the modal");
    return metrics;
}

async function testNewsModal(viewport, suffix) {
    const context = await browserInstance.newContext({ viewport });
    const page = await context.newPage();
    page.on("pageerror", error => failures.push(suffix + " news page error: " + error.message));
    await page.goto(baseURL + "/events/", { waitUntil: "networkidle" });
    await page.locator(".news-card").first().click();
    const modal = page.locator("#modal");
    await modal.waitFor({ state: "visible" });
    const panel = page.locator(".news-modal-panel");
    await panel.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await page.waitForTimeout(100);
    const metrics = await assertCloseAnchored(page, ".news-modal-panel", ".news-modal-close", suffix + " news");
    const scrollbar = await panel.evaluate(element => {
        const style = getComputedStyle(element);
        return { width: style.scrollbarWidth, color: style.scrollbarColor };
    });
    await check(scrollbar.width === "thin", suffix + " news: scrollbar is not styled thin");
    await page.screenshot({ path: outputDir + "/news-" + suffix + ".png", fullPage: false });
    await page.locator(".news-modal-gallery-item").first().click();
    await page.locator("#modal-image-full").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator("#modal-image-full").waitFor({ state: "hidden" });
    await page.locator(".news-modal-close").click();
    await modal.waitFor({ state: "hidden" });
    await context.close();
    return { label: "news-" + suffix, metrics, scrollbar };
}

async function testGraduateModal(viewport, suffix) {
    const context = await browserInstance.newContext({ viewport });
    const page = await context.newPage();
    page.on("pageerror", error => failures.push(suffix + " graduates page error: " + error.message));
    await page.goto(baseURL + "/graduates/", { waitUntil: "networkidle" });
    const trigger = page.locator(".read-more-link").first();
    await trigger.click();
    const modal = page.locator("#graduateModal");
    await check(await modal.evaluate(element => element.classList.contains("active")), suffix + " graduate modal did not open");
    const scrollTarget = viewport.width <= 850
        ? page.locator(".modal-scrollable-container")
        : page.locator(".modal-info-side");
    await scrollTarget.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await page.waitForTimeout(100);
    const metrics = await page.evaluate(() => {
        const panel = document.querySelector(".modal-content-2.wider-modal");
        const close = panel.querySelector(":scope > .modal-close");
        const p = panel.getBoundingClientRect();
        const c = close.getBoundingClientRect();
        const scroller = window.matchMedia("(max-width: 850px)").matches
            ? panel.querySelector(".modal-scrollable-container")
            : panel.querySelector(".modal-info-side");
        return {
            panel: { top: p.top, right: p.right },
            close: { top: c.top, right: c.right },
            scrollTop: scroller.scrollTop,
            scrollHeight: scroller.scrollHeight,
            clientHeight: scroller.clientHeight,
            position: getComputedStyle(close).position,
            scrollbarWidth: getComputedStyle(scroller).scrollbarWidth,
            scrollbarColor: getComputedStyle(scroller).scrollbarColor,
        };
    });
    await check(metrics.scrollHeight > metrics.clientHeight, suffix + " graduates: modal content did not overflow");
    await check(metrics.scrollTop > 0, suffix + " graduates: modal did not scroll");
    await check(metrics.close.right <= metrics.panel.right + 1, suffix + " graduates: close button exceeds panel");
    await check(metrics.close.right >= metrics.panel.right - 72, suffix + " graduates: close button is not near panel right edge");
    await check(metrics.close.top >= metrics.panel.top - 1 && metrics.close.top <= metrics.panel.top + 72,
        suffix + " graduates: close button is not anchored to panel top");
    await check(metrics.position === "absolute", suffix + " graduates: close button is not absolutely anchored");
    await check(metrics.scrollbarWidth === "thin", suffix + " graduates: scrollbar is not styled thin");
    await page.screenshot({ path: outputDir + "/graduates-" + suffix + ".png", fullPage: false });
    await page.locator(".modal-close").click();
    await check(!(await modal.evaluate(element => element.classList.contains("active"))), suffix + " graduates modal did not close");
    await check(await trigger.evaluate(element => element === document.activeElement), suffix + " graduates: focus was not restored");
    await context.close();
    return { label: "graduates-" + suffix, metrics };
}

try {
    const results = [];
    results.push(await testNewsModal({ width: 1440, height: 1000 }, "desktop"));
    results.push(await testGraduateModal({ width: 1440, height: 1000 }, "desktop"));
    results.push(await testNewsModal({ width: 390, height: 844 }, "mobile"));
    results.push(await testGraduateModal({ width: 390, height: 844 }, "mobile"));
    if (failures.length) throw new Error(failures.join("\n"));
    console.log(JSON.stringify({ status: "passed", results }, null, 2));
} catch (error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    await browserInstance.close();
}
