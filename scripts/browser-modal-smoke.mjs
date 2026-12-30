const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
import { mkdir, readFile, writeFile } from "node:fs/promises";

const baseURL = process.env.SMOKE_BASE_URL || "http://127.0.0.1:8080";
const outputDir = "artifacts/browser-modal-smoke";
await mkdir(outputDir, { recursive: true });

const browserInstance = await chromium.launch({ headless: true });
const failures = [];

async function check(condition, message) {
    if (!condition) throw new Error(message);
}

async function revealForVisualCapture(page) {
    await page.evaluate(() => {
        document.querySelectorAll("[data-site-reveal]").forEach(element => {
            element.classList.add("is-revealed");
            element.style.setProperty("opacity", "1", "important");
            element.style.setProperty("transform", "none", "important");
            element.style.setProperty("filter", "none", "important");
            element.style.setProperty("transition", "none", "important");
        });
    });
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


const pinnedAssetUrls = [
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css",
    "https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css",
    "https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/cdn.min.js",
];


async function testRuntimeOriginInventory() {
    const baseOrigin = new URL(baseURL).origin;
    const pages = [
        { name: "home", path: "/", wait: 1500 },
        { name: "plan", path: "/plan/", wait: 400 },
        { name: "enrollment", path: "/enrollment/", wait: 300 },
        { name: "achievements", path: "/achievements/", wait: 300 },
        { name: "contact", path: "/contact/", wait: 300 },
        { name: "partners", path: "/partners/", wait: 400 },
        { name: "events", path: "/events/", wait: 400 },
        { name: "calendar", path: "/events/calendar/", wait: 400 },
        { name: "graduates", path: "/graduates/", wait: 400 },
    ];
    const inventory = [];
    const allOrigins = new Set();

    for (const item of pages) {
        const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
        const page = await context.newPage();
        if (item.name === "events") await routeSmokeNewsImage(page);
        const origins = new Map();
        page.on("request", request => {
            try {
                const parsed = new URL(request.url());
                if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin === baseOrigin) return;
                const entry = origins.get(parsed.origin) || { count: 0, resourceTypes: new Set() };
                entry.count += 1;
                entry.resourceTypes.add(request.resourceType());
                origins.set(parsed.origin, entry);
                allOrigins.add(parsed.origin);
            } catch {
                // Ignore non-URL request targets in the diagnostic inventory.
            }
        });
        const response = await page.goto(baseURL + item.path, {
            waitUntil: "domcontentloaded",
            timeout: 30000,
        });
        await check(
            Boolean(response) && response.status() < 400,
            "Runtime inventory page failed: " + item.path
                + " (HTTP " + (response ? response.status() : "no response") + ")",
        );
        await page.waitForTimeout(item.wait);
        const inlineHandlers = await page.locator("[onclick], [onkeydown], [onkeyup], [onchange], [onsubmit]").count();
        await check(inlineHandlers === 0, item.name + ": inline event handlers remain in rendered page");
        const visualFoundation = await page.evaluate(() => ({
            stylesheet: Array.from(document.styleSheets).some(sheet =>
                sheet.href && /\/static\/css\/visual-refresh(?:\.[a-f0-9]+)?\.css$/.test(new URL(sheet.href).pathname),
            ),
            fontFamily: getComputedStyle(document.body).fontFamily,
        }));
        await check(visualFoundation.stylesheet, item.name + ": shared visual foundation stylesheet was not loaded");
        await check(visualFoundation.fontFamily.includes("Montserrat"), item.name + ": shared typography is not applied");
        const heroHeadingAudit = await page.evaluate(() => Array.from(document.querySelectorAll(
            "main h1, main .page-title, .homepage-hero-title, .admission-hero-title, .news-page-title, "
                + ".calendar-hero-title, .achievements-page-title, .event-detail-title, .graduates-header h1, "
                + ".partners-page-title, .contact-page-title",
        )).filter(element => {
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
        }).map(element => ({
            heading: element.textContent.trim().replace(/\s+/g, " ").slice(0, 90),
            color: getComputedStyle(element).color,
            backgroundImage: getComputedStyle(element).backgroundImage,
        })));
        const blueHeroHeadings = heroHeadingAudit.filter(heading => {
            if (heading.backgroundImage.includes("gradient")) return true;
            const channels = heading.color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
            if (!channels || channels.length !== 3) return false;
            const [red, green, blue] = channels.map(value => value / 255);
            const maximum = Math.max(red, green, blue);
            const minimum = Math.min(red, green, blue);
            const delta = maximum - minimum;
            const lightness = (maximum + minimum) / 2;
            if (delta === 0) return false;
            const saturation = delta / (1 - Math.abs(2 * lightness - 1));
            let hue = 0;
            if (maximum === red) hue = ((green - blue) / delta) % 6;
            else if (maximum === green) hue = (blue - red) / delta + 2;
            else hue = (red - green) / delta + 4;
            hue = (hue * 60 + 360) % 360;
            // Keep dark navy editorial headings; reject readable, saturated blue display text.
            return hue >= 190 && hue <= 250 && saturation >= 0.45 && lightness >= 0.28;
        });
        await check(
            blueHeroHeadings.length === 0,
            item.name + ": saturated blue or gradient hero heading violates the visual contract: "
                + JSON.stringify(blueHeroHeadings),
        );
        const mastheadAlignment = await page.evaluate(() => Array.from(document.querySelectorAll(
            ".news-page-title,.achievements-page-title,.graduates-header h1,.partners-page-title,.contact-page-title,"
                + ".plan-page-title,.admission-hero-title,.calendar-hero-title,.event-detail-title",
        )).filter(element => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && getComputedStyle(element).display !== "none";
        }).map(element => ({
            title: element.textContent.trim().replace(/\s+/g, " ").slice(0, 72),
            alignment: getComputedStyle(element).textAlign,
        })).filter(item => item.alignment !== "center"));
        await check(mastheadAlignment.length === 0,
            item.name + ": public page masthead is not centered: " + JSON.stringify(mastheadAlignment));
        const revealItems = await page.locator("[data-site-reveal]:visible").all();
        for (const revealItem of revealItems) {
            await revealItem.evaluate(element => {
                element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
                // Chromium can coalesce a no-op scrollIntoView when the target is already
                // inside a nested clipped calendar region; explicitly deliver the same
                // viewport event used by the production reveal fallback.
                window.dispatchEvent(new Event("scroll"));
            });
            try {
                await revealItem.evaluate(async element => {
                    if (element.classList.contains("is-revealed")) return;
                    await new Promise((resolve, reject) => {
                        const started = performance.now();
                        const inspect = () => {
                            if (element.classList.contains("is-revealed")) return resolve();
                            if (performance.now() - started > 1200) return reject(new Error("IntersectionObserver did not reveal the element"));
                            requestAnimationFrame(inspect);
                        };
                        requestAnimationFrame(inspect);
                    });
                });
            } catch {
                await check(
                    false,
                    item.name + ": scroll-reveal content stayed hidden after being centered in the viewport",
                );
            }
        }
        await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
        if (item.name === "home") {
            const heroImage = page.locator(".homepage-hero-visual img");
            await check((await heroImage.getAttribute("alt"))?.trim().length > 8, "home: hero image has no useful alternative text");
            await check(await page.locator(".homepage-about-card img[alt]").count() === 2, "home: feature imagery is missing alternative text");
            await check(await page.locator(".homepage-schemas img[alt]").count() === 3, "home: schema images are missing alternative text");
            const featureVisuals = await page.locator(".homepage-about-card .feature-image").evaluateAll(images => images.map(image => {
                const style = getComputedStyle(image);
                const card = image.closest(".feature-card");
                const cardStyle = getComputedStyle(card);
                return { loaded: image.complete && image.naturalWidth > 0, zIndex: style.zIndex, opacity: Number(style.opacity),
                    filter: style.filter, cardRadius: cardStyle.borderRadius, backdrop: cardStyle.backdropFilter || cardStyle.webkitBackdropFilter };
            }));
            await check(featureVisuals.length === 2 && featureVisuals.every(item => item.loaded && Number(item.zIndex) >= 0
                && item.opacity >= .18 && item.cardRadius !== "0px" && item.backdrop !== "none"),
                "home: feature cards lost their image/glass depth treatment: " + JSON.stringify(featureVisuals));
            const heroComposition = await page.locator(".homepage-hero").evaluate(element => {
            const copy = element.querySelector(".homepage-hero-copy");
            const title = copy?.querySelector(".homepage-hero-title");
            const facts = copy?.querySelector(".homepage-hero-facts");
            const action = copy?.querySelector(".homepage-hero-link");
            const copyRect = copy?.getBoundingClientRect();
            const heroRect = element.getBoundingClientRect();
            return {
                copyWidth: copyRect?.width || 0,
                heroWidth: heroRect.width,
                copyAlignment: getComputedStyle(copy).alignItems,
                titleAlignment: getComputedStyle(title).textAlign,
                factsAlignment: getComputedStyle(facts).justifyContent,
                actionAlignment: getComputedStyle(action).alignSelf,
            };
        });
        await check(heroComposition.copyWidth >= heroComposition.heroWidth * .88
            && heroComposition.copyAlignment === "center"
            && heroComposition.titleAlignment === "center"
            && heroComposition.factsAlignment === "center"
            && heroComposition.actionAlignment === "center",
        "homepage hero: programme copy and actions must use the full image-backed composition: "
            + JSON.stringify(heroComposition));
        const heroGeometry = await page.locator(".homepage-hero").evaluate(element => {
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                const header = document.querySelector(".site-header")?.getBoundingClientRect();
                return { top: rect.top, height: rect.height, radius: style.borderRadius, headerBottom: header?.bottom ?? 0 };
            });
            await check(heroGeometry.height >= 480 && parseFloat(heroGeometry.radius) >= 18
                && heroGeometry.top >= heroGeometry.headerBottom + 8,
                "home: hero is clipped, not rectangular, or lacks breathing room below the header: " + JSON.stringify(heroGeometry));
        }
        if (item.name === "events") {
            const newsLayout = await page.locator(".news-grid").evaluate(grid => {
                const card = grid.querySelector(":scope > .news-card");
                if (!card) return { count: 0 };
                const rect = card.getBoundingClientRect();
                const gridRect = grid.getBoundingClientRect();
                const style = getComputedStyle(card);
                const header = document.querySelector(".news-page-header");
                return {
                    count: grid.querySelectorAll(":scope > .news-card").length,
                    width: rect.width,
                    top: rect.top,
                    gridTop: gridRect.top,
                    gridWidth: gridRect.width,
                    headerHeight: header?.getBoundingClientRect().height ?? 0,
                    display: style.display,
                    columns: style.gridTemplateColumns.split(" ").length,
                };
            });
            await check(newsLayout.count === 0 || newsLayout.top <= newsLayout.gridTop + 20,
                "news: first event card is displaced below the grid start: " + JSON.stringify(newsLayout));
            await check(newsLayout.headerHeight <= 380,
                "news: desktop masthead has excessive fixed height and pushes the first event down: "
                    + JSON.stringify(newsLayout));
            if (newsLayout.count > 0) {
                await check(newsLayout.columns === 4 && newsLayout.width < newsLayout.gridWidth / 3,
                    "news: desktop archive must keep even a single publication in the four-column card grid: " + JSON.stringify(newsLayout));
            }
            const desktopNewsSpacing = await page.locator(".news-page").evaluate(element =>
                Number.parseFloat(getComputedStyle(element).marginBottom),
            );
            await check(desktopNewsSpacing <= 48,
                "news: desktop page leaves excessive space between publications and footer: " + desktopNewsSpacing);
            const originalViewport = page.viewportSize();
            await page.setViewportSize({ width: 390, height: 844 });
            const mobileNewsSpacing = await page.locator(".news-page").evaluate(element =>
                Number.parseFloat(getComputedStyle(element).marginBottom),
            );
            await check(mobileNewsSpacing <= 28,
                "news: mobile page leaves excessive space between publications and footer: " + mobileNewsSpacing);
            await page.setViewportSize(originalViewport);
        }
        if (item.name === "achievements") {
            const headingClasses = await page.locator(".achievements-page-title").evaluate(element =>
                Array.from(element.classList).filter(className => className !== "is-revealed").join(" "),
            );
            await check(
                headingClasses === "achievements-page-title",
                "achievements: legacy utility classes must not override the editorial heading component: " + headingClasses,
            );
            const galleryImages = page.locator(".achievements-page .achievements-year-panel img");
            const awards = page.locator(".achievement-awards .achievement-medal");
            await check(await awards.count() === 2, "achievements: first and third place awards must use the branded medal icon treatment");
            const awardLayout = await page.locator(".achievement-awards .bg-yellow-100").first().evaluate(element => {
                const rect = element.getBoundingClientRect();
                const icon = element.querySelector(".achievement-medal")?.getBoundingClientRect();
                return { width: Math.round(rect.width), height: Math.round(rect.height), iconWidth: icon ? Math.round(icon.width) : 0 };
            });
            await check(awardLayout.width > 0 && awardLayout.height >= 100 && awardLayout.iconWidth >= 46,
                "achievements: award panel geometry is compressed or medal icon is missing: " + JSON.stringify(awardLayout));
            const researchRows = page.locator(".achievement-research > .flex");
            await check(await researchRows.count() >= 3, "achievements: research results rows are missing");
            const count = await galleryImages.count();
            for (let imageIndex = 0; imageIndex < count; imageIndex++) {
                const alt = await galleryImages.nth(imageIndex).getAttribute("alt");
                await check(Boolean(alt?.trim()), "achievements: gallery image " + imageIndex + " has empty alternative text");
            }
        }
        const responsiveWidths = [];
        for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            const geometry = await page.evaluate(() => ({
                viewport: window.innerWidth,
                document: document.documentElement.scrollWidth,
                body: document.body.scrollWidth,
                scrolling: Array.from(document.body.querySelectorAll("*"))
                    .filter(element => element.scrollWidth > element.clientWidth + 1)
                    .slice(0, 12)
                    .map(element => ({
                        tag: element.tagName,
                        className: typeof element.className === "string" ? element.className : "",
                        clientWidth: element.clientWidth,
                        scrollWidth: element.scrollWidth,
                        left: Math.round(element.getBoundingClientRect().left),
                        right: Math.round(element.getBoundingClientRect().right),
                    })),
                overflowing: Array.from(document.body.querySelectorAll("*"))
                    .filter(element => {
                        const rect = element.getBoundingClientRect();
                        const style = getComputedStyle(element);
                        return style.display !== "none" && style.visibility !== "hidden"
                            && rect.width > 0 && (rect.left < -1 || rect.right > window.innerWidth + 1)
                            && !element.closest("[data-allow-horizontal-overflow]");
                    })
                    .slice(0, 8)
                    .map(element => ({
                        tag: element.tagName,
                        className: typeof element.className === "string" ? element.className : "",
                        left: Math.round(element.getBoundingClientRect().left),
                        right: Math.round(element.getBoundingClientRect().right),
                    })),
            }));
            await check(geometry.document <= width + 1,
                item.name + ": document overflows at " + width + "px: " + JSON.stringify(geometry));
            if (item.name === "achievements") {
                const awardIcon = await page.locator(".achievement-medal").first().evaluate(element => {
                    const rect = element.getBoundingClientRect();
                    return { width: Math.round(rect.width), height: Math.round(rect.height) };
                });
                await check(awardIcon.width >= (width <= 640 ? 46 : 56)
                    && awardIcon.height >= (width <= 640 ? 46 : 56),
                "achievements: medal icon collapsed at " + width + "px: " + JSON.stringify(awardIcon));
                const heading = await page.locator(".achievements-page-header .achievements-page-title").evaluate(element => {
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return {
                        width: rect.width,
                        height: rect.height,
                        background: style.backgroundImage,
                        color: style.color,
                        text: element.textContent.trim(),
                    };
                });
                await check(heading.width > 0 && heading.height > 0
                    && heading.background === "none" && heading.color === "rgb(8, 46, 75)"
                    && heading.text === "Достижения",
                item.name + ": editorial masthead is not styled or visible at " + width + "px: "
                    + JSON.stringify(heading));
            }
            responsiveWidths.push({ width, document: geometry.document, body: geometry.body });
        }
        console.log("RESPONSIVE_PAGE_SMOKE=" + JSON.stringify({ page: item.name, widths: responsiveWidths }));
        if (item.name === "events" || item.name === "achievements") {
            await page.locator('img[loading="lazy"]').evaluateAll(images => {
                images.forEach(image => image.setAttribute("loading", "eager"));
            });
            await page.waitForFunction(() => {
                const images = Array.from(document.querySelectorAll('img[loading="eager"]'));
                return images.every(image => image.complete && image.naturalWidth > 0);
            }, null, { timeout: 10000 });
            await revealForVisualCapture(page);
            await page.screenshot({
                path: outputDir + "/" + item.name + "-page-desktop.png",
                fullPage: true,
            });
            await page.setViewportSize({ width: 390, height: 844 });
            await page.screenshot({
                path: outputDir + "/" + item.name + "-page-mobile.png",
                fullPage: true,
            });
            await page.setViewportSize({ width: 1440, height: 1000 });
        }
        if (item.name === "achievements") {
            const slider = page.locator(".achievements-slider");
            await slider.waitFor({ state: "visible", timeout: 10000 });
            const dots = slider.locator("button[aria-pressed]");
            await check(await dots.count() > 1, "achievements: slider indicators are missing accessible state");
            const before = await dots.evaluateAll(elements => elements.findIndex(element => element.getAttribute("aria-pressed") === "true"));
            await slider.focus();
            await page.keyboard.press("ArrowRight");
            await page.waitForFunction(previous => {
                const buttons = Array.from(document.querySelectorAll(".achievements-slider button[aria-pressed]"));
                return buttons.findIndex(element => element.getAttribute("aria-pressed") === "true") !== previous;
            }, before);
            const after = await dots.evaluateAll(elements => elements.findIndex(element => element.getAttribute("aria-pressed") === "true"));
            await check(after !== before, "achievements: arrow-key navigation did not change the active photo");
        }
        if (item.name === "graduates") {
            const filterButtons = page.locator(".filter-btn-1[data-filter-year]");
            if (await filterButtons.count() > 1) {
                await filterButtons.nth(1).click();
                await check(await filterButtons.nth(1).getAttribute("aria-pressed") === "true", "graduates: selected year filter did not expose aria-pressed=true");
                await check(await filterButtons.first().getAttribute("aria-pressed") === "false", "graduates: inactive all-years filter retained aria-pressed=true");
            }
        }
        if (item.name === "calendar") {
            await page.waitForFunction(
                () => typeof window.selectMonth === "function"
                    && typeof window.selectDay === "function"
                    && typeof window.changeYear === "function",
                null,
                { timeout: 10000 },
            );
        }
        inventory.push({
            page: item.name,
            origins: Array.from(origins.entries()).map(([origin, data]) => ({
                origin,
                requests: data.count,
                resourceTypes: Array.from(data.resourceTypes).sort(),
            })),
        });
        await context.close();
    }

    const responsiveContext = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const responsivePage = await responsiveContext.newPage();
    await responsivePage.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
    const footerWidths = [];
    for (const width of [320, 375, 560, 768, 1024, 1440]) {
        await responsivePage.setViewportSize({ width, height: 900 });
        const footerMetrics = await responsivePage.locator(".site-footer").evaluate(element => {
            const rect = element.getBoundingClientRect();
            const grid = element.querySelector(".site-footer-grid");
            return {
                left: rect.left,
                right: rect.right,
                width: rect.width,
                clientWidth: element.clientWidth,
                scrollWidth: element.scrollWidth,
                gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
            };
        });
        await check(footerMetrics.left >= -1 && footerMetrics.right <= width + 1,
            "footer: horizontal overflow at viewport " + width + "px");
        await check(footerMetrics.scrollWidth <= footerMetrics.clientWidth + 1,
            "footer: content overflows its surface at viewport " + width + "px: " + JSON.stringify(footerMetrics));
        if (width <= 560) await check(footerMetrics.gridColumns === 1,
            "footer: mobile columns did not collapse at " + width + "px");
        if (width > 560 && width <= 960) await check(footerMetrics.gridColumns === 2,
            "footer: tablet layout did not use two columns at " + width + "px");
        footerWidths.push({ width, columns: footerMetrics.gridColumns, scrollWidth: footerMetrics.scrollWidth });
    }
    await responsiveContext.close();
    console.log("RESPONSIVE_FOOTER_SMOKE=" + JSON.stringify(footerWidths));

    await writeFile(
        outputDir + "/runtime-origins.json",
        JSON.stringify(inventory, null, 2) + "\n",
        "utf8",
    );
    console.log("RUNTIME_ORIGIN_INVENTORY=" + JSON.stringify(inventory));
    return {
        label: "runtime-origin-inventory",
        pages: pages.length,
        origins: Array.from(allOrigins).sort(),
    };
}

async function testProfessorModal(viewport, suffix) {
    const context = await browserInstance.newContext({ viewport });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    const response = await page.goto(baseURL + "/plan/", { waitUntil: "domcontentloaded" });
    await check(Boolean(response) && response.status() === 200, suffix + " professors: plan page did not load");
    const firstCard = page.locator("#plan-page .professor-card").first();
    await firstCard.waitFor({ state: "visible" });
    await firstCard.click();
    const modal = page.locator("#plan-page .professor-modal");
    await modal.waitFor({ state: "visible", timeout: 5000 });
    const metrics = await page.evaluate(() => {
        const card = document.querySelector("#plan-page .professor-card");
        const cardDisciplines = card?.querySelector(".professor-card-disciplines");
        const modal = document.querySelector("#plan-page .professor-modal");
        const body = modal?.querySelector(".professor-modal-body");
        const tabs = modal?.querySelector(".professor-discipline-tabs");
        const measure = element => element ? {
            clientWidth: element.clientWidth,
            scrollWidth: element.scrollWidth,
            overflowX: getComputedStyle(element).overflowX,
        } : null;
        return {
            viewport: window.innerWidth,
            document: document.documentElement.scrollWidth,
            modalWidth: modal?.getBoundingClientRect().width,
            cardDisciplines: measure(cardDisciplines),
            body: measure(body),
            tabs: measure(tabs),
            footerCount: modal?.querySelectorAll(".professor-modal-footer").length ?? 0,
        };
    });
    await check(metrics.document <= viewport.width + 1,
        suffix + " professors: document horizontal overflow: " + JSON.stringify(metrics));
    await check(metrics.modalWidth <= viewport.width - 8,
        suffix + " professors: dialog exceeds viewport: " + JSON.stringify(metrics));
    await check(!metrics.cardDisciplines || metrics.cardDisciplines.scrollWidth <= metrics.cardDisciplines.clientWidth + 1,
        suffix + " professors: discipline chips overflow their card: " + JSON.stringify(metrics));
    await check(!metrics.body || metrics.body.scrollWidth <= metrics.body.clientWidth + 1,
        suffix + " professors: dialog body has horizontal overflow: " + JSON.stringify(metrics));
    await check(!metrics.tabs || (metrics.tabs.scrollWidth <= metrics.tabs.clientWidth + 1
        && !["auto", "scroll"].includes(metrics.tabs.overflowX)),
        suffix + " professors: discipline tabs create horizontal scrolling: " + JSON.stringify(metrics));
    await check(metrics.footerCount === 0, suffix + " professors: redundant modal footer is still rendered");
    await page.screenshot({ path: outputDir + "/professor-modal-" + suffix + ".png", fullPage: false });
    await page.locator("#plan-page .professor-modal-close").click();
    await modal.waitFor({ state: "hidden" });
    await check(pageErrors.length === 0, suffix + " professors: browser errors: " + pageErrors.join(" | "));
    await context.close();
    return { label: "professor-modal-" + suffix, status: "passed", metrics };
}

async function testPinnedAssets() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const statuses = new Map();
    const failures = [];
    const integrityErrors = [];
    page.on("response", response => {
        if (pinnedAssetUrls.includes(response.url())) statuses.set(response.url(), response.status());
    });
    page.on("requestfailed", request => {
        if (pinnedAssetUrls.includes(request.url())) failures.push(request.url());
    });
    page.on("console", message => {
        if (message.type() === "error" && /integrity|subresource/i.test(message.text())) {
            integrityErrors.push(message.text());
        }
    });

    const mainResponse = await page.goto(baseURL + "/events/", { waitUntil: "domcontentloaded" });
    const responseHeaders = await mainResponse.allHeaders();
    await check(Boolean(responseHeaders["content-security-policy-report-only"]),
        "CSP Report-Only header was not enabled in the production Compose smoke test");
    await check(responseHeaders["reporting-endpoints"] === 'csp-endpoint="/csp-report/"',
        "Reporting-Endpoints header is missing or malformed");
    await check(!responseHeaders["content-security-policy"],
        "An enforcing Content-Security-Policy header must remain disabled");
    const reportResponse = await context.request.post(baseURL + "/csp-report/", {
        data: JSON.stringify({
            "csp-report": {
                "effective-directive": "script-src-elem",
                "blocked-uri": "https://blocked.example/test.js",
                "source-file": baseURL + "/events/",
                "disposition": "report",
                "line-number": 1,
            },
        }),
        headers: { "Content-Type": "application/csp-report" },
    });
    await check(reportResponse.status() === 204, "CSP report collector did not accept a valid report");
    await page.waitForFunction(
        () => Boolean(window.Alpine),
        null,
        { timeout: 10000 },
    );
    const stylesheets = await page.evaluate(() =>
        Array.from(document.styleSheets, sheet => sheet.href).filter(Boolean),
    );
    const expectedStylesheets = pinnedAssetUrls.filter(url => url.endsWith(".css"));
    for (const url of expectedStylesheets) {
        await check(stylesheets.includes(url), "Pinned stylesheet was not applied: " + url);
    }

    await page.goto(baseURL + "/partners/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.partnerMapReady === true, null, { timeout: 15000 });
    for (const url of pinnedAssetUrls) {
        await check(statuses.get(url) === 200, "Pinned asset did not return HTTP 200: " + url);
    }
    await check(failures.length === 0, "Pinned assets failed to load: " + failures.join(", "));
    await check(integrityErrors.length === 0, "Browser reported SRI errors: " + integrityErrors.join(" | "));
    await context.close();
    return { label: "pinned-assets-and-csp-report-only", status: "passed", assets: pinnedAssetUrls.length, reportCollector: 204 };
}


async function testPlanResponsiveLayout() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/plan/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.Alpine && document.querySelectorAll(".semester-btn").length === 4);
    await page.waitForFunction(() => document.querySelectorAll(".professor-card").length > 0);
    const professorCardContent = await page.locator(".professor-card").evaluateAll(cards => cards.map((card, index) => {
        const read = selector => {
            const element = card.querySelector(selector);
            const rect = element?.getBoundingClientRect();
            const style = element ? getComputedStyle(element) : null;
            return {
                text: element?.textContent?.trim() || "",
                visible: Boolean(element && rect && rect.width > 0 && rect.height > 0
                    && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0),
            };
        };
        return {
            index,
            name: read(".professor-card-name"),
            position: read(".professor-card-position"),
            section: read(".professor-card-section-label"),
            disciplines: Array.from(card.querySelectorAll(".professor-discipline-chip"))
                .filter(element => element.getClientRects().length > 0).length,
            image: card.querySelector(".professor-card-photo")?.getAttribute("src") || "",
            cardText: card.innerText.trim(),
        };
    }));
    const incompleteProfessorCards = professorCardContent.filter(card =>
        !card.name.text || !card.name.visible || !card.position.text || !card.position.visible
        || !card.section.text || !card.section.visible || card.disciplines === 0 || !card.image
    );
    await check(professorCardContent.length === 12,
        "Plan explorer: expected all 12 professor cards, got " + professorCardContent.length);
    await check(incompleteProfessorCards.length === 0,
        "Plan explorer: professor cards have missing or invisible content: " + JSON.stringify(incompleteProfessorCards));
    const courseCount = await page.locator(".course-item").count();
    await check(courseCount > 0, "Plan explorer: selected semester has no rendered courses");
    await check(await page.locator(".plan-course-count").textContent().then(value => /\d+ дисциплин/.test(value)),
        "Plan explorer: selected semester course count is not displayed");
    await check(await page.locator(".professors-heading .header").evaluate(element => element.getBoundingClientRect().width
        >= element.parentElement.getBoundingClientRect().width - 1),
    "Plan explorer: professor heading does not span the available section width");

    const widths = [320, 360, 390, 430, 768, 1024, 1440];
    const geometry = [];
    for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        const metrics = await page.evaluate(() => {
            const rect = selector => {
                const element = document.querySelector(selector);
                const box = element?.getBoundingClientRect();
                return box ? { left: box.left, right: box.right, width: box.width, height: box.height } : null;
            };
            return {
                viewport: document.documentElement.clientWidth,
                document: document.documentElement.scrollWidth,
                explorer: rect("#plan-page"),
                semesterRail: rect(".plan-semester-rail"),
                courseSurface: rect(".plan-course-surface"),
                firstProfessor: rect(".professor-card"),
                professorPhoto: rect(".professor-card-photo"),
            };
        });
        await check(metrics.document <= width + 1,
            "Plan explorer: document overflows at " + width + "px: " + JSON.stringify(metrics));
        for (const [label, box] of Object.entries({
            explorer: metrics.explorer, semesterRail: metrics.semesterRail,
            courseSurface: metrics.courseSurface, firstProfessor: metrics.firstProfessor,
            professorPhoto: metrics.professorPhoto,
        })) {
            await check(Boolean(box) && box.width > 0 && box.left >= -1 && box.right <= width + 1,
                "Plan explorer: " + label + " is outside viewport at " + width + "px: " + JSON.stringify(metrics));
        }
        geometry.push({ width, ...metrics });
        if (width === 390) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/plan-responsive-mobile.png", fullPage: true }); }
        if (width === 1440) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/plan-responsive-desktop.png", fullPage: true }); }
    }

    await page.locator(".professor-card").first().click();
    const dialog = page.locator(".professor-modal[role=\"dialog\"]");
    await dialog.waitFor({ state: "visible" });
    await page.setViewportSize({ width: 390, height: 844 });
    const modalMetrics = await dialog.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const close = element.querySelector(".professor-modal-close").getBoundingClientRect();
        return {
            left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
            closeRight: close.right, closeTop: close.top,
            maxHeight: getComputedStyle(element).maxHeight,
        };
    });
    await check(modalMetrics.left >= -1 && modalMetrics.right <= 391
        && modalMetrics.top >= -1 && modalMetrics.bottom <= 845,
    "Professor dialog: mobile modal exceeds viewport: " + JSON.stringify(modalMetrics));
    await check(modalMetrics.closeRight <= modalMetrics.right + 1 && modalMetrics.closeTop >= modalMetrics.top - 1,
        "Professor dialog: mobile close control is outside the dialog");
    await page.screenshot({ path: outputDir + "/professor-modal-mobile.png", fullPage: false });
    await dialog.getByRole("button", { name: "Закрыть окно преподавателя" }).click();
    await dialog.waitFor({ state: "hidden" });
    await check(pageErrors.length === 0, "Plan responsive browser errors: " + pageErrors.join(" | "));
    await context.close();
    return { label: "plan-responsive-and-professor-modal", status: "passed", widths, geometry, modalMetrics };
}

async function testAdmissionAndEventDetail() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/enrollment/", { waitUntil: "domcontentloaded" });
    await page.locator(".admission-page").waitFor({ state: "visible" });
    await page.waitForFunction(() => {
        const element = document.querySelector(".admission-page");
        return element && element.getAnimations().every(animation => animation.playState === "finished");
    }, null, { timeout: 5000 });
    await check(await page.locator(".admission-step[role='listitem']").count() === 8,
        "Admission page: expected all eight original steps");
    await check(await page.locator(".admission-stats .number-container").count() === 2,
        "Admission page: places and tuition figures are missing");
    await check(await page.locator("#documents li").count() === 5,
        "Admission page: original document list is incomplete");
    await check(await page.locator(".admission-hero-title").isVisible(),
        "Admission page: editorial hero title is missing");
    const backToTop = page.locator(".scroll-to-top");
    await check(await backToTop.evaluate(element => element.tagName === "BUTTON"
        && element.type === "button" && element.getAttribute("aria-label")
        && element.getAttribute("aria-hidden") === "true" && element.tabIndex === -1),
        "Admission page: scroll-to-top control must be a labelled, initially hidden button");
    const admissionVisual = await page.locator(".admission-hero-title").evaluate(element => ({
        background: getComputedStyle(element).backgroundImage,
        radius: getComputedStyle(element).borderRadius,
        color: getComputedStyle(element).color,
        alignment: getComputedStyle(element).textAlign,
    }));
    await check(admissionVisual.background === "none" && admissionVisual.radius === "0px"
        && admissionVisual.color === "rgb(8, 46, 75)" && admissionVisual.alignment === "center",
        "Admission page: centered editorial masthead contract is not applied: " + JSON.stringify(admissionVisual));
    const admissionHeaderVisual = await page.locator(".admission-heading").evaluate(element => {
        const kicker = element.querySelector(".admission-kicker");
        const title = element.querySelector(".admission-hero-title");
        const intro = element.querySelector(".admission-intro");
        const box = node => { const r = node.getBoundingClientRect(); return { left:r.left,right:r.right,width:r.width }; };
        return {
            alignment:getComputedStyle(element).textAlign,
            kickerAlignment:getComputedStyle(kicker).justifyContent,
            title:box(title), intro:box(intro), kicker:box(kicker),
            divider:getComputedStyle(element,"::after").width,
        };
    });
    await check(admissionHeaderVisual.alignment === "center"
        && admissionHeaderVisual.kickerAlignment === "center"
        && Math.abs((admissionHeaderVisual.title.left + admissionHeaderVisual.title.right) / 2
            - (admissionHeaderVisual.intro.left + admissionHeaderVisual.intro.right) / 2) <= 2
        && admissionHeaderVisual.divider === "84px",
        "Admission page: kicker, title and intro must form one centered editorial masthead: "
            + JSON.stringify(admissionHeaderVisual));
    const admissionCtaVisual = await page.locator(".admission-documents-cta-copy").evaluate(element => ({
        color: getComputedStyle(element).color,
        background: getComputedStyle(element.parentElement).backgroundImage,
    }));
    await check(admissionCtaVisual.color === "rgb(255, 255, 255)"
        && admissionCtaVisual.background.includes("gradient"),
        "Admission page: CTA copy must remain white and readable over its branded gradient: "
            + JSON.stringify(admissionCtaVisual));
    const admissionWidths = [];
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const metrics = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth,
            document: document.documentElement.scrollWidth,
            heading: (() => { const r = document.querySelector(".admission-heading h1").getBoundingClientRect(); return { left: r.left, right: r.right }; })(),
            steps: (() => { const r = document.querySelector(".admission-steps").getBoundingClientRect(); return { left: r.left, right: r.right }; })(),
        }));
        await check(metrics.document <= width + 1,
            "Admission page: horizontal overflow at " + width + "px: " + JSON.stringify(metrics));
        await check(metrics.heading.left >= -1 && metrics.heading.right <= width + 1
            && metrics.steps.left >= -1 && metrics.steps.right <= width + 1,
        "Admission page: primary content exceeds viewport at " + width + "px: " + JSON.stringify(metrics));
        const topButtonState = await backToTop.evaluate(element => ({
            hidden: element.getAttribute("aria-hidden"), tabIndex: element.tabIndex,
        }));
        if (width === 390) {
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
            await page.waitForFunction(() => document.querySelector(".scroll-to-top")?.classList.contains("show"));
            await check(await backToTop.getAttribute("aria-hidden") === "false" && await backToTop.evaluate(element => element.tabIndex === 0),
                "Admission page: visible scroll-to-top control is not keyboard accessible");
            await backToTop.click();
            await page.waitForFunction(() => window.scrollY < 10);
            await check(await backToTop.getAttribute("aria-hidden") === "true" && await backToTop.evaluate(element => element.tabIndex === -1),
                "Admission page: hidden scroll-to-top control remains keyboard reachable");
        }
        admissionWidths.push({ width, ...metrics, topButtonState });
        if (width === 390) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/admission-mobile.png", fullPage: true }); }
        if (width === 1440) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/admission-desktop.png", fullPage: true }); }
    }

    await page.goto(baseURL + "/events/calendar/", { waitUntil: "domcontentloaded" });
    const eventLink = page.locator("a.calendar-event-card").filter({ hasText: "Browser event detail smoke test" }).first();
    await eventLink.waitFor({ state: "visible", timeout: 10000 });
    const eventHref = await eventLink.getAttribute("href");
    await check(/^\/events\/event\/\d+\/$/.test(eventHref || ""),
        "Event detail: seeded event URL is missing or malformed: " + eventHref);
    await page.goto(new URL(eventHref, baseURL).toString(), { waitUntil: "domcontentloaded" });
    await page.locator("article.event-detail-article").waitFor({ state: "visible" });
    await check(await page.locator(".event-detail-title").textContent().then(value => value.trim().length > 0),
        "Event detail: title is empty");
    await check(await page.locator(".event-detail-description").isVisible(),
        "Event detail: description is missing");
    await check(await page.locator(".event-detail-meta .meta-card").count() > 0,
        "Event detail: event metadata cards are missing");
    const fallbackCover = await page.locator(".event-detail-image-placeholder").evaluate(element => {
        const frame = element.getBoundingClientRect();
        const art = element.querySelector(".event-detail-placeholder-art")?.getBoundingClientRect();
        const caption = element.querySelector(".event-detail-placeholder-caption");
        const frameStyle = getComputedStyle(element);
        const captionStyle = caption ? getComputedStyle(caption) : null;
        return {
            width: frame.width, height: frame.height,
            artWidthRatio: art ? art.width / frame.width : 0,
            background: frameStyle.backgroundImage,
            captionColor: captionStyle?.color,
            captionSize: Number.parseFloat(captionStyle?.fontSize || "0"),
        };
    });
    await check(fallbackCover.width > 0 && fallbackCover.height >= 240
        && fallbackCover.artWidthRatio >= .7
        && fallbackCover.background.includes("linear-gradient")
        && fallbackCover.captionColor === "rgb(255, 255, 255)"
        && fallbackCover.captionSize >= 11,
        "Event detail: missing photography must have a high-contrast full-bleed editorial cover: "
            + JSON.stringify(fallbackCover));
    const eventMetaVisual = await page.locator(".event-detail-meta .meta-card").first().evaluate(element => ({
        backgroundImage: getComputedStyle(element).backgroundImage,
        color: getComputedStyle(element).color,
        icon: Boolean(element.querySelector(".event-meta-icon i")),
    }));
    await check(eventMetaVisual.backgroundImage.includes("linear-gradient")
        && eventMetaVisual.backgroundImage.includes("rgb(255, 255, 255)")
        && eventMetaVisual.color !== "rgb(255, 255, 255)" && eventMetaVisual.icon,
        "Event detail: metadata should use readable light gradient surfaces and proper icons: "
            + JSON.stringify(eventMetaVisual));
    await check(await page.locator(".event-detail-title").evaluate(element => getComputedStyle(element).textAlign) === "center",
        "Event detail: editorial title should be centered");
    const eventFrame = await page.locator(".event-detail-article").evaluate(element => {
        const style = getComputedStyle(element);
        return {
            overflow: style.overflow,
            radius: Number.parseFloat(style.borderTopLeftRadius),
            background: style.backgroundColor,
            backgroundImage: style.backgroundImage,
            border: style.borderTopWidth,
        };
    });
    await check(eventFrame.overflow === "hidden" && eventFrame.radius >= 20
        && (eventFrame.background !== "rgba(0, 0, 0, 0)" || eventFrame.backgroundImage !== "none")
        && Number.parseFloat(eventFrame.border) >= 1,
        "Event detail: publication content must sit inside its restored editorial frame: "
            + JSON.stringify(eventFrame));
    const eventEditorialStyle = await page.locator(".event-detail-description").evaluate(element => ({
        background: getComputedStyle(element).backgroundColor,
        lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
        fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
        borderRadius: getComputedStyle(element).borderRadius,
    }));
    await check(eventEditorialStyle.background === "rgb(255, 255, 255)"
        && eventEditorialStyle.lineHeight >= eventEditorialStyle.fontSize * 1.65,
        "Event detail: reading surface must remain calm and comfortably readable: " + JSON.stringify(eventEditorialStyle));
    const eventBackLink = page.locator(".event-detail-back-link");
    await check(await eventBackLink.isVisible()
        && Number.parseFloat(await eventBackLink.evaluate(element => getComputedStyle(element).minHeight)) >= 44,
        "Event detail: calendar return link must have a comfortable touch target");
    const eventWidths = [];
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const metrics = await page.evaluate(() => {
            const rect = selector => {
                const element = document.querySelector(selector);
                const r = element?.getBoundingClientRect();
                return r ? { left: r.left, right: r.right, width: r.width } : null;
            };
            return {
                viewport: document.documentElement.clientWidth,
                document: document.documentElement.scrollWidth,
                title: rect(".event-detail-title"),
                description: rect(".event-detail-description"),
                meta: rect(".event-detail-meta"),
                image: rect(".event-detail-image"),
                metaColumns: getComputedStyle(document.querySelector(".event-detail-meta>.grid")).gridTemplateColumns
                    .split(" ").filter(Boolean).length,
            };
        });
        await check(metrics.document <= width + 1,
            "Event detail: horizontal overflow at " + width + "px: " + JSON.stringify(metrics));
        await check(metrics.metaColumns === (width <= 700 ? 1 : 2),
            "Event detail: metadata must use the intended responsive column count at " + width + "px: "
                + JSON.stringify(metrics));
        for (const [label, box] of Object.entries({ title: metrics.title, description: metrics.description, meta: metrics.meta })) {
            if (box) await check(box.left >= -1 && box.right <= width + 1,
                "Event detail: " + label + " exceeds viewport at " + width + "px: " + JSON.stringify(metrics));
        }
        eventWidths.push({ width, ...metrics });
        if (width === 390) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/event-detail-mobile.png", fullPage: true }); }
        if (width === 1440) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/event-detail-desktop.png", fullPage: true }); }
    }
    await check(pageErrors.length === 0,
        "Admission/event detail browser errors: " + pageErrors.join(" | "));
    await context.close();
    return {
        label: "admission-and-event-detail-responsive",
        status: "passed",
        admissionWidths,
        eventHref,
        eventWidths,
    };
}

async function testPlanCourseModal() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/plan/", { waitUntil: "domcontentloaded" });
    const trigger = page.locator(".course-item").first();
    const modal = page.locator("#modal");
    const closeButton = page.getByRole("button", { name: "Закрыть окно курса" });
    await check(await modal.isHidden(), "Plan course dialog must be hidden on initial page load");
    const professorBackdrop = page.locator(".professor-modal-backdrop");
    await check(await professorBackdrop.isHidden(), "Professor dialog must be hidden on initial page load");
    await check(await professorBackdrop.getAttribute("aria-hidden") === "true", "Closed professor backdrop must expose aria-hidden=true");
    await check(await trigger.getAttribute("tabindex") === "0", "Plan modal trigger is not keyboard focusable");
    await check(await trigger.getAttribute("aria-controls") === "modal", "Plan modal trigger is not associated with its dialog");
    await check(await trigger.getAttribute("aria-expanded") === "false", "Closed course trigger must expose aria-expanded=false");
    await trigger.focus();
    await page.keyboard.press("Enter");
    await modal.waitFor({ state: "visible" });
    await check(await modal.getAttribute("role") === "dialog", "Plan course surface is missing dialog semantics");
    await check(await modal.getAttribute("aria-modal") === "true", "Plan course dialog is not modal");
    await check(await modal.getAttribute("aria-labelledby") === "course-modal-title", "Plan course dialog has no accessible title");
    await check(await modal.getAttribute("aria-hidden") === "false", "Plan modal did not expose its open state");
    await check(await trigger.getAttribute("aria-expanded") === "true", "Open course trigger must expose aria-expanded=true");
    await check(await modal.getAttribute("aria-describedby") === "course-modal-description", "Plan modal description is not connected to its dialog");
    await page.waitForFunction(() => document.activeElement?.id === "course-modal-close");
    await check(await closeButton.evaluate(element => document.activeElement === element), "Plan modal did not move focus to its close button");
    await page.keyboard.press("Tab");
    await check(await page.locator("#course-material-link").evaluate(element => document.activeElement === element), "Plan modal tab order did not advance to the material link");
    await page.keyboard.press("Tab");
    await check(await page.locator("#course-modal-dismiss").evaluate(element => document.activeElement === element), "Plan modal tab order did not reach the bottom close button");
    await page.keyboard.press("Tab");
    await check(await closeButton.evaluate(element => document.activeElement === element), "Plan modal did not trap focus at the end of the tab order");
    await page.keyboard.press("Shift+Tab");
    await check(await page.locator("#course-modal-dismiss").evaluate(element => document.activeElement === element), "Plan modal did not trap reverse focus at the start of the tab order");
    const link = page.locator("#course-material-link");
    await check((await link.getAttribute("href")).startsWith("https://www.tyuiu.ru/"), "Plan modal material link is missing its HTTPS destination");
    await check((await link.getAttribute("rel")).includes("noopener"), "Plan modal external link is missing noopener");
    await page.screenshot({ path: outputDir + "/plan-course-modal.png", fullPage: false });
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    await check(await modal.getAttribute("aria-hidden") === "true", "Plan course dialog remained exposed after closing");
    await check(await trigger.getAttribute("aria-expanded") === "false", "Closing the course dialog did not reset aria-expanded");
    await check(await trigger.evaluate(element => document.activeElement === element), "Plan modal did not restore focus to the course trigger after Escape");
    await check(!(await page.locator("body").evaluate(element => element.classList.contains("modal-open"))), "Plan modal left body scrolling locked after close");
    await trigger.click();
    await closeButton.click();
    await modal.waitFor({ state: "hidden" });
    await check(await trigger.evaluate(element => document.activeElement === element), "Plan modal close button did not restore focus");

    const professorCard = page.locator(".professor-card").first();
    const professorDialog = page.locator("#professor-modal-dialog");
    await check(await professorCard.getAttribute("aria-controls") === "professor-modal-dialog", "Professor card is not associated with its dialog");
    await check(await professorCard.getAttribute("aria-expanded") === "false", "Closed professor card must expose aria-expanded=false");
    await professorCard.click();
    await professorDialog.waitFor({ state: "visible" });
    await check(await professorBackdrop.getAttribute("aria-hidden") === "false", "Open professor backdrop must expose aria-hidden=false");
    await check(await professorDialog.getAttribute("aria-modal") === "true", "Professor dialog must expose modal semantics");
    await check(await professorDialog.getAttribute("role") === "dialog", "Professor surface is missing dialog semantics");
    await check(await professorDialog.getAttribute("aria-hidden") === "false", "Professor dialog did not expose its open state");
    await check(await professorDialog.getAttribute("aria-describedby") === "professor-modal-description", "Professor dialog description is not connected");
    await check(await professorCard.getAttribute("aria-expanded") === "true", "Open professor card must expose aria-expanded=true");
    await page.waitForFunction(() => {
        const close = document.querySelector(".professor-modal-close");
        return close && close.getClientRects().length > 0 && document.activeElement === close;
    });
    const professorFocusables = professorDialog.locator('a[href]:visible, button:not([disabled]):visible, [tabindex]:not([tabindex="-1"]):visible');
    const professorFocusCount = await professorFocusables.count();
    await check(professorFocusCount >= 3, "Professor dialog must expose its close control and interactive contacts/tabs");
    const firstProfessorControl = professorFocusables.first();
    const lastProfessorControl = professorFocusables.last();
    await firstProfessorControl.focus();
    await page.keyboard.press("Shift+Tab");
    await check(await lastProfessorControl.evaluate(element => document.activeElement === element), "Professor dialog did not trap reverse focus at the first control");
    await page.keyboard.press("Tab");
    await check(await firstProfessorControl.evaluate(element => document.activeElement === element), "Professor dialog did not trap focus at the last control");
    const disciplineTabs = professorDialog.locator(".professor-discipline-tabs button");
    await check(await disciplineTabs.count() >= 2, "Professor dialog should expose all disciplines as switchable tabs");
    const initialDiscipline = await professorDialog.locator(".professor-modal-body h4").textContent();
    await disciplineTabs.nth(1).click();
    const switchedDiscipline = await professorDialog.locator(".professor-modal-body h4").textContent();
    await check(initialDiscipline !== switchedDiscipline, "Professor discipline tab did not update the selected discipline");
    await check(await disciplineTabs.nth(1).getAttribute("aria-pressed") === "true", "Selected discipline tab did not expose aria-pressed");
    await page.keyboard.press("Escape");
    await professorDialog.waitFor({ state: "hidden" });
    await check(await professorBackdrop.getAttribute("aria-hidden") === "true", "Closed professor backdrop must restore aria-hidden=true");
    await check(await professorDialog.getAttribute("aria-hidden") === "true", "Closed professor dialog must expose aria-hidden=true");
    await check(await professorCard.getAttribute("aria-expanded") === "false", "Closing professor dialog did not reset aria-expanded");
    await check(await professorCard.evaluate(element => document.activeElement === element), "Professor dialog did not restore focus to its card");
    await check(pageErrors.length === 0, "Plan modal browser errors: " + pageErrors.join(" | "));
    await context.close();
    return { label: "plan-course-and-professor-modal-accessibility", status: "passed" };
}

async function testPlanSkillsRendering() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/plan/", { waitUntil: "domcontentloaded" });
    const professorCard = page.locator(".professor-card").first();
    await professorCard.waitFor({ state: "visible" });
    await professorCard.click();
    const professorDialog = page.getByRole("dialog", { name: /Вотчель Виталий Андреевич/ });
    await professorDialog.waitFor({ state: "visible" });
    const firstSkill = professorDialog.locator(".professor-modal-body section:first-child ul li").first();
    await firstSkill.waitFor({ state: "visible" });
    const result = await firstSkill.evaluate(element => ({
        childTags: Array.from(element.children, child => child.tagName),
        label: element.querySelector("strong")?.textContent.trim(),
        description: element.querySelector("span")?.textContent.trim(),
        hasHtmlDirective: Boolean(element.closest("[x-html]")),
    }));
    await check(result.childTags.join(",") === "STRONG,SPAN", "Plan skills: expected safe strong/span text structure");
    await check(["Знать:", "Уметь:", "Владеть:"].includes(result.label), "Plan skills: label was not rendered as text");
    await check(Boolean(result.description), "Plan skills: description is empty");
    await check(!result.hasHtmlDirective, "Plan skills: x-html remains on rendered content");
    await check(await page.locator("[x-html]").count() === 0, "Plan page still contains x-html directives");
    await professorDialog.getByRole("button", { name: "Закрыть окно преподавателя" }).click();
    await professorDialog.waitFor({ state: "hidden" });
    await check(pageErrors.length === 0, "Plan skills: browser errors: " + pageErrors.join(" | "));
    await page.screenshot({ path: outputDir + "/plan-skills.png", fullPage: false });
    await context.close();
    return { label: "plan-skills-safe-rendering", status: "passed", result };
}

async function routeSmokeNewsImage(page) {
    const image = await readFile(new URL("../static/img/header/header-1.png", import.meta.url));
    await page.route("https://example.com/browser-modal-smoke.jpg", route => route.fulfill({
        status: 200,
        contentType: "image/png",
        body: image,
    }));
}

async function testNewsModal(viewport, suffix) {
    const context = await browserInstance.newContext({ viewport });
    const page = await context.newPage();
    page.on("pageerror", error => failures.push(suffix + " news page error: " + error.message));
    await routeSmokeNewsImage(page);
    await page.goto(baseURL + "/events/", { waitUntil: "networkidle" });
    const newsHeading = page.locator(".news-page-title");
    await check(await newsHeading.count() === 1, suffix + " news: page title is missing");
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const headingMetrics = await newsHeading.evaluate(element => {
            const style = getComputedStyle(element);
            const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
            return {
                contentHeight: element.clientHeight - padding,
                lineHeight: Number.parseFloat(style.lineHeight),
                whiteSpace: style.whiteSpace,
                clientWidth: element.clientWidth,
                scrollWidth: element.scrollWidth,
            };
        });
        await check(headingMetrics.whiteSpace !== "nowrap"
            && headingMetrics.lineHeight > 0
            && headingMetrics.contentHeight >= headingMetrics.lineHeight * .9
            && headingMetrics.scrollWidth <= headingMetrics.clientWidth + 1,
        suffix + " news: heading has forced no-wrap or horizontal overflow at " + width + "px: " + JSON.stringify(headingMetrics));
    }
    await page.setViewportSize(viewport);
    const trigger = page.locator(".news-card").first();
    const modal = page.locator("#modal");
    await trigger.focus();
    await check(await modal.getAttribute("aria-hidden") === "true",
        suffix + " news: closed dialog is not hidden from assistive technology");
    await check(await trigger.getAttribute("aria-expanded") === "false",
        suffix + " news: closed trigger has incorrect expanded state");
    await page.keyboard.press("Enter");
    await modal.waitFor({ state: "visible" });
    await check(await modal.getAttribute("aria-hidden") === "false",
        suffix + " news: open dialog is hidden from assistive technology");
    await check(await trigger.getAttribute("aria-expanded") === "true",
        suffix + " news: open trigger has incorrect expanded state");
    const closeButton = page.locator(".news-modal-close");
    await check(await modal.getAttribute("aria-describedby") === "modal-body",
        suffix + " news: dialog description is not connected");
    await check(await closeButton.evaluate(element => document.activeElement === element),
        suffix + " news: focus was not moved to the close button");
    await page.keyboard.press("Shift+Tab");
    await check(await page.locator(".news-modal-vk-link")
        .evaluate(element => document.activeElement === element),
        suffix + " news: reverse Tab did not wrap to the last modal link");
    await page.keyboard.press("Tab");
    await check(await closeButton.evaluate(element => document.activeElement === element),
        suffix + " news: Tab did not wrap to the close button");
    await page.keyboard.press("Tab");
    await check(await page.locator(".news-modal-gallery-item").first()
        .evaluate(element => document.activeElement === element),
        suffix + " news: Tab did not move focus into the image gallery");
    await page.keyboard.press("Shift+Tab");
    await check(await closeButton.evaluate(element => document.activeElement === element),
        suffix + " news: reverse Tab did not return to the close button");
    const panel = page.locator(".news-modal-panel");
    await panel.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await page.waitForTimeout(100);
    const metrics = await assertCloseAnchored(page, ".news-modal-panel", ".news-modal-close", suffix + " news");
    const scrollbar = await panel.evaluate(element => {
        const style = getComputedStyle(element);
        const gallery = element.querySelector(".news-modal-gallery");
        const galleryStyle = gallery ? getComputedStyle(gallery) : null;
        return { width: style.scrollbarWidth, color: style.scrollbarColor,
            overflowX: style.overflowX, overflowY: style.overflowY, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
            galleryOverflowX: galleryStyle?.overflowX ?? "missing", galleryDirection: galleryStyle?.flexDirection ?? "missing",
            galleryClientWidth: gallery?.clientWidth ?? 0, galleryScrollWidth: gallery?.scrollWidth ?? 0 };
    });
    await check(scrollbar.width === "thin", suffix + " news: scrollbar is not styled thin");
    await check(scrollbar.overflowY === "auto" && scrollbar.galleryDirection === "row",
        suffix + " news: vertical scrolling must stay inside the dialog and photos must form a horizontal strip: " + JSON.stringify(scrollbar));
    await check(scrollbar.overflowX === "hidden" && scrollbar.galleryOverflowX === "auto"
        && scrollbar.scrollWidth <= scrollbar.clientWidth + 1
        && (scrollbar.galleryScrollWidth >= scrollbar.galleryClientWidth || scrollbar.galleryClientWidth === 0),
        suffix + " news: horizontal gallery overflow escaped the modal panel: " + JSON.stringify(scrollbar));
    await page.screenshot({ path: outputDir + "/news-" + suffix + ".png", fullPage: false });
    const galleryTrigger = page.locator(".news-modal-gallery-item").first();
    await galleryTrigger.click();
    const fullImageModal = page.locator("#modal-image-full");
    await fullImageModal.waitFor({ state: "visible" });
    await check(await fullImageModal.getAttribute("aria-hidden") === "false",
        suffix + " news image viewer: open dialog is hidden from assistive technology");
    await check(await modal.getAttribute("aria-hidden") === "true",
        suffix + " news image viewer: background news dialog was not hidden from assistive technology");
    await check(await galleryTrigger.getAttribute("aria-expanded") === "true",
        suffix + " news image viewer: gallery trigger did not expose its expanded state");
    const fullImageClose = page.locator(".news-full-image-close");
    await check(await fullImageClose.evaluate(element => document.activeElement === element),
        suffix + " news image viewer: focus was not moved to its close button");
    await check((await page.locator("#modal-image-full-img").getAttribute("alt"))?.includes("фотография 1"),
        suffix + " news image viewer: active image has no contextual alternative text");
    await page.keyboard.press("Tab");
    await check(await page.locator(".news-full-image-prev")
        .evaluate(element => document.activeElement === element),
        suffix + " news image viewer: focus did not wrap inside the viewer");
    await page.keyboard.press("Escape");
    await fullImageModal.waitFor({ state: "hidden" });
    await check(await fullImageModal.getAttribute("aria-hidden") === "true",
        suffix + " news image viewer: closed dialog remained exposed to assistive technology");
    await check(await modal.getAttribute("aria-hidden") === "false",
        suffix + " news image viewer: closing did not restore the background news dialog");
    await check(await galleryTrigger.getAttribute("aria-expanded") === "false",
        suffix + " news image viewer: closing did not reset the gallery trigger state");
    await check(await galleryTrigger.evaluate(element => document.activeElement === element),
        suffix + " news image viewer: focus was not restored to the gallery trigger");
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    await check(await trigger.evaluate(element => document.activeElement === element),
        suffix + " news modal: focus was not restored to the news card");
    await check(!(await page.locator("body").evaluate(element => element.classList.contains("no-scroll"))),
        suffix + " news modal: body scrolling remained locked after close");
    await trigger.click();
    await closeButton.click();
    await modal.waitFor({ state: "hidden" });
    await context.close();
    return { label: "news-" + suffix, metrics, scrollbar };
}

async function testGraduateModal(viewport, suffix) {
    const context = await browserInstance.newContext({ viewport });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/graduates/", { waitUntil: "networkidle" });
    await check(pageErrors.length === 0, suffix + " graduates: JavaScript failed before interactions: " + pageErrors.join(" | "));
    const filterButtons = page.locator(".filter-btn-1");
    await check(await filterButtons.count() >= 2, suffix + " graduates filter buttons are missing");
    await filterButtons.nth(1).click();
    await check(
        await filterButtons.nth(1).evaluate(element => element.classList.contains("active")),
        suffix + " graduates filter did not activate",
    );
    const filterStatus = page.locator("#graduateFilterStatus");
    await check((await filterStatus.innerText()).includes("Выпускники"),
        suffix + " graduates: live filter status was not updated");
    await filterButtons.first().click();
    await check((await filterStatus.innerText()).includes("Показаны"),
        suffix + " graduates: all-years status was not restored");
    const trigger = page.locator(".read-more-link").first();
    const modal = page.locator("#graduateModal");
    await check(await modal.getAttribute("aria-hidden") === "true",
        suffix + " graduates: closed dialog is not hidden from assistive technology");
    await check(await trigger.getAttribute("aria-expanded") === "false",
        suffix + " graduates: closed trigger has incorrect expanded state");
    await trigger.click();
    await check(await modal.evaluate(element => element.classList.contains("active")), suffix + " graduate modal did not open");
    await check(await modal.getAttribute("aria-hidden") === "false",
        suffix + " graduates: open dialog is hidden from assistive technology");
    await check(await trigger.getAttribute("aria-expanded") === "true",
        suffix + " graduates: open trigger has incorrect expanded state");
    await check(await modal.getAttribute("aria-describedby") === "modalDesc",
        suffix + " graduates: dialog description is not connected");
    await check(await page.locator(".modal-close").evaluate(element => document.activeElement === element),
        suffix + " graduates: opening the dialog did not move focus to close");
    const focusableDialogItems = modal.locator('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    const focusableCount = await focusableDialogItems.count();
    await check(focusableCount >= 1, suffix + " graduates: dialog has no focusable controls");
    await page.keyboard.press("Shift+Tab");
    await check(await focusableDialogItems.nth(focusableCount - 1).evaluate(element => element === document.activeElement),
        suffix + " graduates: Shift+Tab did not wrap focus to the last dialog control");
    await page.keyboard.press("Tab");
    await check(await page.locator(".modal-close").evaluate(element => document.activeElement === element),
        suffix + " graduates: Tab did not wrap focus to the first dialog control");
    const graduateName = (await page.locator("#modalName").innerText()).trim();
    const modalPhoto = page.locator("#modalPhoto");
    if (await modalPhoto.isVisible()) {
        await check(await modalPhoto.getAttribute("alt") === "Фотография выпускника: " + graduateName,
            suffix + " graduates: modal portrait alt text does not identify the displayed graduate");
    }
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
    await check(await modal.getAttribute("aria-hidden") === "true",
        suffix + " graduates: closed dialog retained aria-hidden=false");
    await check(await trigger.getAttribute("aria-expanded") === "false",
        suffix + " graduates: close button did not reset trigger expanded state");
    await check(await trigger.evaluate(element => element === document.activeElement), suffix + " graduates: focus was not restored");
    await trigger.click();
    await page.keyboard.press("Escape");
    await check(!(await modal.evaluate(element => element.classList.contains("active"))),
        suffix + " graduates: Escape did not close the dialog");
    await check(await modal.getAttribute("aria-hidden") === "true",
        suffix + " graduates: Escape did not hide the dialog from assistive technology");
    await check(await trigger.getAttribute("aria-expanded") === "false",
        suffix + " graduates: Escape did not reset trigger expanded state");
    await check(await trigger.evaluate(element => element === document.activeElement),
        suffix + " graduates: Escape did not restore focus");
    await trigger.click();
    await modal.evaluate(element => element.click());
    await check(!(await modal.evaluate(element => element.classList.contains("active"))),
        suffix + " graduates: backdrop click did not close the dialog");
    await check(await trigger.evaluate(element => element === document.activeElement),
        suffix + " graduates: backdrop close did not restore focus");
    await context.close();
    return { label: "graduates-" + suffix, metrics };
}



async function testAchievementsEditorial() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    const response = await page.goto(baseURL + "/achievements/", { waitUntil: "networkidle" });
    await check(Boolean(response) && response.status() === 200,
        "achievements: page did not load");
    const heading = page.locator(".achievements-page-title");
    await check(await heading.isVisible() && (await heading.innerText()).trim() === "Достижения",
        "achievements: editorial page heading is missing");
    const headingStyle = await heading.evaluate(element => {
        const style = getComputedStyle(element);
        return {
            alignment: style.textAlign,
            background: style.backgroundImage,
            radius: style.borderRadius,
            color: style.color,
        };
    });
    await check(headingStyle.alignment === "center" && headingStyle.background === "none"
        && headingStyle.radius === "0px" && headingStyle.color === "rgb(8, 46, 75)",
        "achievements: centered editorial masthead contract is not applied: " + JSON.stringify(headingStyle));

    const tabs = page.locator(".achievements-period-tabs [role='tab']");
    const firstPanel = page.locator("#achievements-panel-2022");
    const secondPanel = page.locator("#achievements-panel-2023");
    await check(await tabs.count() === 2, "achievements: expected both reporting periods");
    await check(await tabs.nth(0).getAttribute("aria-selected") === "true"
        && await firstPanel.isVisible() && !(await secondPanel.isVisible()),
        "achievements: initial tab and panel state are inconsistent");
    await tabs.nth(1).click();
    await page.waitForFunction(() => {
        const tab = document.querySelector("#achievements-tab-2023");
        const panel = document.querySelector("#achievements-panel-2023");
        return tab?.getAttribute("aria-selected") === "true"
            && panel && getComputedStyle(panel).display !== "none";
    }, null, { timeout: 3000 });
    const switchedState = await page.evaluate(() => ({
        selected: document.querySelector("#achievements-tab-2023")?.getAttribute("aria-selected"),
        firstSelected: document.querySelector("#achievements-tab-2022")?.getAttribute("aria-selected"),
        firstDisplay: getComputedStyle(document.querySelector("#achievements-panel-2022")).display,
        secondDisplay: getComputedStyle(document.querySelector("#achievements-panel-2023")).display,
    }));
    await check(switchedState.selected === "true" && switchedState.firstSelected === "false"
        && switchedState.firstDisplay === "none" && switchedState.secondDisplay !== "none",
        "achievements: selecting the second reporting period did not switch panels: " + JSON.stringify(switchedState));
    await page.keyboard.press("ArrowLeft");
    await page.waitForFunction(() => {
        const tab = document.querySelector("#achievements-tab-2022");
        const panel = document.querySelector("#achievements-panel-2022");
        return tab?.getAttribute("aria-selected") === "true"
            && tab === document.activeElement && panel && getComputedStyle(panel).display !== "none";
    }, null, { timeout: 3000 });
    await check(await tabs.nth(0).getAttribute("aria-selected") === "true"
        && await tabs.nth(0).evaluate(element => element === document.activeElement)
        && await firstPanel.isVisible() && !(await secondPanel.isVisible()),
        "achievements: left-arrow tab navigation did not restore the first period");

    const slider = page.locator(".achievements-slider");
    await check(await slider.count() === 1, "achievements: student photo carousel is missing");
    const slideImage = slider.locator("[data-achievements-image]");
    await page.waitForFunction(() => {
        const image = document.querySelector("[data-achievements-image]");
        return Boolean(image && image.complete && image.naturalWidth > 0);
    });
    const dots = slider.locator("[data-achievements-dot]");
    await check(await dots.count() === 7 && await dots.nth(0).getAttribute("aria-pressed") === "true",
        "achievements: carousel pagination does not expose its initial active slide");
    const firstSource = await slideImage.getAttribute("src");
    await slider.getByRole("button", { name: "Следующее фото достижения" }).click();
    await page.waitForFunction(previous => document.querySelector("[data-achievements-image]")?.getAttribute("src") !== previous, firstSource);
    await check(await dots.nth(1).getAttribute("aria-pressed") === "true",
        "achievements: next-photo control did not update the active slide");
    await dots.nth(0).click();
    await check((await slideImage.getAttribute("src"))?.includes("student-goal-1"),
        "achievements: pagination did not restore the first photo");
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await check(await dots.nth(1).getAttribute("aria-pressed") === "true",
        "achievements: keyboard carousel navigation did not update the active slide");

    const widths = [];
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const metrics = await page.evaluate(() => {
            const headingRect = document.querySelector(".achievements-page-title").getBoundingClientRect();
            const content = document.querySelector(".achievements-content");
            const sections = Array.from(document.querySelectorAll(".achievements-year-panel-2022 .achievement-section"));
            return {
                viewport: document.documentElement.clientWidth,
                document: document.documentElement.scrollWidth,
                heading: { left: headingRect.left, right: headingRect.right, width: headingRect.width, alignment: getComputedStyle(document.querySelector(".achievements-page-title")).textAlign },
                content: { left: content.getBoundingClientRect().left, right: content.getBoundingClientRect().right, width: content.getBoundingClientRect().width },
                panel: { display: getComputedStyle(document.querySelector("#achievements-panel-2022")).display, columns: getComputedStyle(document.querySelector("#achievements-panel-2022")).gridTemplateColumns.split(" ").length },
                researchColumns: getComputedStyle(document.querySelector("#achievements-panel-2022 .achievement-research")).gridTemplateColumns.split(" ").length,
                sectionsOutside: sections.filter(section => {
                    const rect = section.getBoundingClientRect();
                    return rect.width > 0 && (rect.left < -1 || rect.right > window.innerWidth + 1);
                }).length,
            };
        });
        await check(metrics.document <= width + 1 && metrics.heading.left >= -1
            && metrics.heading.right <= width + 1 && metrics.content.left >= -1
            && metrics.content.right <= width + 1 && metrics.sectionsOutside === 0
            && metrics.heading.alignment === "center"
            && metrics.panel.columns === (width <= 760 ? 1 : 2)
            && metrics.researchColumns === (width <= 520 ? 1 : 3),
            "achievements: editorial composition, masthead alignment or responsive metrics grid failed at " + width + "px: " + JSON.stringify(metrics));
        widths.push({ width, ...metrics });
        if (width === 390) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/achievements-mobile.png", fullPage: true }); }
        if (width === 1440) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/achievements-desktop.png", fullPage: true }); }
    }
    await check(pageErrors.length === 0,
        "achievements: browser errors: " + pageErrors.join(" | "));
    await context.close();
    return { label: "achievements-editorial-responsive-and-interactions", status: "passed", widths };
}

async function testContactResponsive() {
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
        const context = await browserInstance.newContext({ viewport: { width, height: 900 } });
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(error.message));
        const response = await page.goto(baseURL + "/contact/", { waitUntil: "networkidle" });
        await check(Boolean(response) && response.status() === 200,
            "contacts: page did not load at " + width + "px");
        const metrics = await page.evaluate(() => {
            const root = document.querySelector(".contact-page");
            const layout = document.querySelector(".contact-layout");
            const bounds = root.getBoundingClientRect();
            const links = Array.from(root.querySelectorAll("a"));
            return {
                viewport: document.documentElement.clientWidth,
                scrollWidth: document.documentElement.scrollWidth,
                pageWidth: bounds.width,
                layoutColumns: getComputedStyle(layout).gridTemplateColumns.split(" ").length,
                links: links.length,
                unnamedLinks: links.filter(link => !(link.innerText || "").trim()).length,
                qrImages: Array.from(root.querySelectorAll(".contact-qr-link img")).map(image => ({
                    alt: image.alt, loading: image.loading, decoding: image.decoding,
                })),
            };
        });
        await check(metrics.scrollWidth <= metrics.viewport,
            "contacts: horizontal page overflow at " + width + "px: " + JSON.stringify(metrics));
        await check(metrics.pageWidth > 0 && metrics.links >= 4 && metrics.unnamedLinks === 0,
            "contacts: primary layout or contact links are incomplete: " + JSON.stringify(metrics));
        await check(metrics.qrImages.length === 2
            && metrics.qrImages.every(image => image.alt && image.loading === "lazy" && image.decoding === "async"),
            "contacts: QR images need descriptive alternatives and deferred decoding: " + JSON.stringify(metrics));
        await check(pageErrors.length === 0,
            "contacts: browser errors at " + width + "px: " + pageErrors.join(" | "));
        await revealForVisualCapture(page);
        await page.screenshot({ path: outputDir + "/contact-" + width + ".png", fullPage: true });
        await context.close();
    }
    return { label: "contact-responsive", status: "passed", widths: [320, 360, 390, 430, 768, 1024, 1440] };
}

async function testGraduatesEditorialResponsive() {
    const widths = [320, 360, 390, 430, 768, 1024, 1440];
    const snapshots = [];
    for (const width of widths) {
        const context = await browserInstance.newContext({
            viewport: { width, height: 900 },
            reducedMotion: width === 360 ? "reduce" : "no-preference",
        });
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(error.message));
        const response = await page.goto(baseURL + "/graduates/", { waitUntil: "networkidle" });
        await check(Boolean(response) && response.status() === 200,
            "graduates editorial: page did not load at " + width + "px");
        const metrics = await page.evaluate(() => {
            const root = document.querySelector(".graduates-section");
            const container = document.querySelector(".graduates-container");
            const heading = document.querySelector(".graduates-header h1");
            const grid = document.querySelector(".graduates-grid");
            const cards = Array.from(document.querySelectorAll(".graduate-card"));
            const rect = element => {
                const value = element.getBoundingClientRect();
                return { left: value.left, right: value.right, width: value.width, height: value.height };
            };
            return {
                viewport: document.documentElement.clientWidth,
                documentWidth: document.documentElement.scrollWidth,
                heading: heading ? rect(heading) : null,
                container: container ? rect(container) : null,
                emptyState: (() => {
                    const element = document.querySelector(".empty-state");
                    const art = element?.querySelector(".empty-state-art");
                    return element ? { bounds: rect(element), pillars: document.querySelectorAll(".empty-state-pillar").length,
                        artVisible: Boolean(art && art.getBoundingClientRect().width > 0),
                        columns: getComputedStyle(element).gridTemplateColumns.split(" ").length,
                        maxWidth: getComputedStyle(element).maxWidth,
                        title: element.querySelector("h2")?.textContent.trim() || "" } : null;
                })(),
                gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
                cards: cards.map(card => ({
                    bounds: rect(card),
                    clientWidth: card.clientWidth,
                    scrollWidth: card.scrollWidth,
                    name: (card.querySelector(".graduate-name")?.textContent || "").trim(),
                    action: card.querySelector(".read-more-link")?.getBoundingClientRect().toJSON() || null,
                })),
                filter: (() => {
                    const element = document.querySelector(".filter-section");
                    if (!element) return null;
                    const style = getComputedStyle(element);
                    return { overflowX: style.overflowX, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
                })(),
            };
        });
        await check(metrics.documentWidth <= metrics.viewport,
            "graduates editorial: page has horizontal overflow at " + width + "px: " + JSON.stringify(metrics));
        await check(metrics.heading && metrics.heading.width > 0
            && metrics.heading.left >= -1 && metrics.heading.right <= metrics.viewport + 1,
            "graduates editorial: heading escapes the content grid at " + width + "px: " + JSON.stringify(metrics));
        if (metrics.cards.length) {
            await check(metrics.cards.every(card =>
                card.name && card.bounds.width > 0 && card.bounds.left >= -1
                && card.bounds.right <= metrics.viewport + 1
                && card.scrollWidth <= card.clientWidth + 1
                && card.action && card.action.width > 0),
                "graduates editorial: profile card content is clipped or outside the viewport at "
                    + width + "px: " + JSON.stringify(metrics));
        } else {
            await check(metrics.emptyState && metrics.emptyState.bounds.width >= metrics.viewport * .78
                && metrics.emptyState.bounds.height >= 320 && metrics.emptyState.pillars === 3
                && metrics.emptyState.columns === (width <= 760 ? 1 : 2)
                && metrics.emptyState.maxWidth === "none"
                && metrics.emptyState.artVisible && metrics.emptyState.title.length > 20,
                "graduates editorial: empty archive must retain a full editorial composition, not a small placeholder: "
                    + JSON.stringify(metrics));
        }
        if (width <= 640) {
            if (metrics.cards.length) await check(metrics.gridColumns === 1,
                "graduates editorial: mobile archive should use a single editorial column at "
                    + width + "px: " + JSON.stringify(metrics));
            if (metrics.cards.length) await check(metrics.filter && metrics.filter.overflowX === "auto",
                "graduates editorial: year filters should remain horizontally scrollable on mobile");
        } else if (metrics.cards.length === 1) {
            const card = metrics.cards[0].bounds;
            await check(metrics.gridColumns === 1
                && Math.abs((card.left + card.right) / 2 - metrics.viewport / 2) <= 3,
                "graduates editorial: a single graduate profile must be centered on wider screens: "
                    + JSON.stringify(metrics));
        } else if (metrics.cards.length > 1 && width <= 980) {
            await check(metrics.gridColumns === 2,
                "graduates editorial: tablet archive should use two columns at "
                    + width + "px: " + JSON.stringify(metrics));
        } else if (metrics.cards.length > 1) {
            await check(metrics.gridColumns === 3,
                "graduates editorial: desktop archive should use three columns at "
                    + width + "px: " + JSON.stringify(metrics));
        }
        if (width === 390 || width === 1440) {
            await revealForVisualCapture(page);
            await page.screenshot({
                path: outputDir + "/graduates-editorial-" + width + ".png",
                fullPage: true,
            });
        }
        if (width === 390 && metrics.cards.length) {
            const action = page.locator(".graduate-card .read-more-link").first();
            await action.hover();
            const hover = await action.evaluate(element => {
                const style = getComputedStyle(element);
                const parse = value => {
                    const match = value.match(/[\d.]+/g) || [];
                    return match.map(Number);
                };
                const foreground = parse(style.color);
                const background = parse(style.backgroundColor);
                const luminance = values => {
                    const channels = values.slice(0, 3).map(value => {
                        const channel = value / 255;
                        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
                    });
                    return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
                };
                const first = luminance(foreground);
                const second = luminance(background);
                return {
                    color: style.color,
                    background: style.backgroundColor,
                    contrast: (Math.max(first, second) + .05) / (Math.min(first, second) + .05),
                    transform: style.transform,
                };
            });
            await check(hover.contrast >= 4.5,
                "graduates editorial: profile action hover contrast is below WCAG AA: " + JSON.stringify(hover));
            const firstFilter = page.locator(".filter-btn-1").first();
            await firstFilter.focus();
            await page.keyboard.press("Enter");
            await check(await firstFilter.getAttribute("aria-pressed") === "true",
                "graduates editorial: year filter cannot be activated with the keyboard");
            const secondFilter = page.locator(".filter-btn-1").nth(1);
            await secondFilter.focus();
            await page.keyboard.press("Space");
            await check(await secondFilter.getAttribute("aria-pressed") === "true",
                "graduates editorial: year filter does not respond to Space");
        }
        await check(pageErrors.length === 0,
            "graduates editorial: browser errors at " + width + "px: " + pageErrors.join(" | "));
        snapshots.push({ width, ...metrics });
        await context.close();
    }
    return { label: "graduates-editorial-responsive", status: "passed", widths: snapshots };
}

async function testPartnerMapInteractions(viewport, suffix) {
    const context = await browserInstance.newContext({ viewport });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    const response = await page.goto(baseURL + "/partners/", { waitUntil: "domcontentloaded" });
    await check(Boolean(response) && response.status() === 200, suffix + " partners: page did not load");
    const masthead = await page.locator(".partners-page-header").evaluate(element => {
        const rect = element.getBoundingClientRect();
        const title = element.querySelector(".partners-page-title").getBoundingClientRect();
        const intro = element.querySelector(".partners-page-intro").getBoundingClientRect();
        return {
            titleAlign: getComputedStyle(element.querySelector(".partners-page-title")).textAlign,
            introAlign: getComputedStyle(element.querySelector(".partners-page-intro")).textAlign,
            titleCenter: Math.abs((title.left + title.right) / 2 - (rect.left + rect.right) / 2),
            introCenter: Math.abs((intro.left + intro.right) / 2 - (rect.left + rect.right) / 2),
        };
    });
    await check(masthead.titleAlign === "center" && masthead.introAlign === "center"
        && masthead.titleCenter <= 2 && masthead.introCenter <= 2,
    suffix + " partners: page masthead is not centered: " + JSON.stringify(masthead));
    await page.waitForFunction(() => window.partnerMapReady === true, null, { timeout: 10000 });
    await page.waitForFunction(() => window.partnerMapTilesReady === true, null, { timeout: 20000 });
    const markers = page.locator("#partners-map .partner-map-marker");
    await check(await markers.count() === 8, suffix + " partners: expected eight geographic city markers");
    const visibleMarkerCount = await markers.evaluateAll(elements => {
        const mapBounds = document.querySelector("#partners-map").getBoundingClientRect();
        return elements.filter(element => {
            const bounds = element.getBoundingClientRect();
            return bounds.width > 0 && bounds.height > 0
                && bounds.right > mapBounds.left && bounds.left < mapBounds.right
                && bounds.bottom > mapBounds.top && bounds.top < mapBounds.bottom;
        }).length;
    });
    const minimumVisibleMarkers = viewport.width <= 640 ? 3 : 8;
    await check(visibleMarkerCount >= minimumVisibleMarkers,
        suffix + " partners: too few city markers are visible initially; visible "
            + visibleMarkerCount + ", expected at least " + minimumVisibleMarkers);
    const tiles = page.locator("#partners-map .partners-map-tile");
    await check(await tiles.count() > 0, suffix + " partners: geographic map tiles were not rendered");
    await page.waitForFunction(() => Array.from(
        document.querySelectorAll("#partners-map .partners-map-tile"),
    ).some(tile => tile.complete && tile.naturalWidth > 0), null, { timeout: 20000 });
    const tileSources = await tiles.evaluateAll(images => images.map(image => image.currentSrc || image.src));
    await check(tileSources.some(source => source.includes("tile.openstreetmap.org/")),
        suffix + " partners: OpenStreetMap tiles were not requested");
    await page.screenshot({ path: outputDir + "/partners-initial-" + suffix + ".png", fullPage: false });

    const popupTrigger = markers.nth(4);
    await popupTrigger.click();
    const popup = page.locator("#partners-map .partner-map-popup");
    await popup.waitFor({ state: "visible", timeout: 5000 });
    await check((await popup.innerText()).trim().length > 0, suffix + " partners: marker popup is empty");
    await check(await popup.getAttribute("role") === "dialog"
        && await popup.getAttribute("aria-modal") === "false"
        && await popup.getAttribute("aria-labelledby") === "partner-map-popup-title",
    suffix + " partners: popup dialog semantics are incomplete");
    await check(await popupTrigger.getAttribute("aria-expanded") === "true",
        suffix + " partners: active marker did not expose its expanded state");
    const popupPlacement = await page.evaluate(() => {
        const marker = document.querySelector("#partners-map .partner-map-marker[aria-expanded='true']");
        const popup = document.querySelector("#partners-map .partner-map-popup");
        const markerBounds = marker.getBoundingClientRect();
        const popupBounds = popup.getBoundingClientRect();
        const horizontalGap = Math.max(0, popupBounds.left - markerBounds.right, markerBounds.left - popupBounds.right);
        const verticalGap = Math.max(0, popupBounds.top - markerBounds.bottom, markerBounds.top - popupBounds.bottom);
        return { horizontalGap, verticalGap, inside: popupBounds.left >= document.querySelector("#partners-map").getBoundingClientRect().left
            && popupBounds.right <= document.querySelector("#partners-map").getBoundingClientRect().right
            && popupBounds.top >= document.querySelector("#partners-map").getBoundingClientRect().top
            && popupBounds.bottom <= document.querySelector("#partners-map").getBoundingClientRect().bottom };
    });
    await check(popupPlacement.inside && Math.min(popupPlacement.horizontalGap, popupPlacement.verticalGap) <= 16,
        suffix + " partners: marker popup is not anchored to its city or overflows the map: " + JSON.stringify(popupPlacement));
    await check(await page.locator(".partner-map-popup-close").evaluate(element => element === document.activeElement),
        suffix + " partners: opening the popup did not move focus to its close control");
    await page.keyboard.press("Escape");
    await check(await popup.count() === 0, suffix + " partners: Escape did not close the marker popup");
    await check(await popupTrigger.getAttribute("aria-expanded") === "false",
        suffix + " partners: Escape did not reset the marker expanded state");
    await check(await popupTrigger.evaluate(element => element === document.activeElement),
        suffix + " partners: Escape did not restore focus to the marker");
    await popupTrigger.click();
    await page.locator(".partner-map-popup-close").click();
    await check(await popup.count() === 0, suffix + " partners: close control did not dismiss the marker popup");
    await check(await popupTrigger.evaluate(element => element === document.activeElement),
        suffix + " partners: close control did not restore focus to the marker");
    const initialZoom = await page.evaluate(() => window.partnerMap.getZoom());
    await check(await page.locator("#partners-map-zoom-in").isVisible()
        && await page.locator("#partners-map-zoom-out").isVisible()
        && await page.locator("#partners-map-reset").isVisible(),
    suffix + " partners: styled zoom and reset controls are not visible");
    await check(await page.locator("#partners-map-zoom").getAttribute("aria-valuetext") === "100%",
        suffix + " partners: zoom range has no readable initial value");
    await page.locator("#partners-map-zoom-in").click();
    await page.waitForFunction(() => window.partnerMap.getZoom() > 3);
    await check(await page.locator("#partners-map-zoom").getAttribute("aria-valuetext") === "115%",
        suffix + " partners: zoom buttons did not update the accessible value");
    await page.locator("#partners-map-zoom-out").click();
    await page.waitForFunction(() => Math.abs(window.partnerMap.getZoom() - 3) < 0.001);
    await page.locator("#partners-map-zoom").evaluate(input => {
        input.value = "600";
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(() => Math.abs(window.partnerMap.getZoom() - 6) < 0.001);
    await page.waitForFunction(() => document.querySelector("#partners-map-zoom-value").textContent === "800%");
    await check(await page.locator("#partners-map-zoom").getAttribute("aria-valuetext") === "800%",
        suffix + " partners: slider did not update its accessible value text");
    await check(await page.evaluate(() => window.partnerMap.getZoom()) === 6,
        suffix + " partners: zoom slider did not update map scale");
    await page.locator("#partners-map-reset").click();
    await page.waitForFunction(() => Math.abs(window.partnerMap.getZoom() - 3) < 0.001);
    await markers.nth(4).click();
    await page.locator("#partners-map-zoom").evaluate(input => {
        input.value = "620";
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(() => window.partnerMap.getZoom() > 6);
    await check(await popup.isVisible(),
        suffix + " partners: zooming removed the active city popup");
    const expandedMarkers = page.locator("#partners-map .partner-map-marker[aria-expanded='true']");
    await check(await expandedMarkers.count() === 1,
        suffix + " partners: active popup was not rebound to its marker after map redraw");
    await page.keyboard.press("Escape");
    await check(await popup.count() === 0,
        suffix + " partners: Escape did not close the popup after map redraw");
    await check(await expandedMarkers.count() === 0,
        suffix + " partners: closing after map redraw did not reset the marker expanded state");
    await check(await page.locator("#partners-map .partner-map-marker").nth(4)
        .evaluate(element => element === document.activeElement),
        suffix + " partners: focus was not restored to the redrawn marker");
    await page.waitForFunction(() => window.partnerMapTilesReady === true, null, { timeout: 20000 });
    const attribution = await page.locator(".partners-map-frame .partners-map-attribution").innerText();
    await check(attribution.includes("OpenStreetMap"),
        suffix + " partners: map attribution is missing");
    await page.screenshot({ path: outputDir + "/partners-" + suffix + ".png", fullPage: false });
    await page.locator("#partners-map-reset").click();
    await page.waitForFunction(() => Math.abs(window.partnerMap.getZoom() - 3) < 0.001);
    await check(await page.locator("#partners-map-zoom-value").textContent() === "100%",
        suffix + " partners: reset control did not restore the default zoom label");
    await check(pageErrors.length === 0, suffix + " partners: browser errors: " + pageErrors.join(" | "));
    const markerCount = await markers.count();
    await context.close();
    return { label: "partners-map-" + suffix, status: "passed", markers: markerCount, initialZoom, zoom: 6 };
}

async function testAdminBrandingAndStyles() {
    const username = process.env.ADMIN_VISUAL_SMOKE_USERNAME;
    const password = process.env.ADMIN_VISUAL_SMOKE_PASSWORD;
    await check(Boolean(username && password), "admin: visual smoke credentials are required");
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/admin/login/", { waitUntil: "domcontentloaded" });
    await page.locator("#id_username").fill(username);
    await page.locator("#id_password").fill(password);
    await page.locator("#login-form button[type=submit]").click();
    await page.waitForURL(url => url.pathname === "/admin/");
    const branding = page.locator(".admin-brand");
    await branding.waitFor({ state: "visible" });
    await check(await page.locator(".admin-brand-stat").count() === 3, "admin: expected all three visit statistic cards");
    const adminStylesheetLoaded = await page.locator('link[rel="stylesheet"]').evaluateAll(links =>
        links.some(link => /\/static\/css\/admin(?:\.[a-f0-9]+)?\.css$/.test(new URL(link.href).pathname)),
    );
    await check(adminStylesheetLoaded, "admin: admin.css stylesheet link is missing");
    const computed = await page.evaluate(() => ({
        brandingDisplay: getComputedStyle(document.querySelector(".admin-brand")).display,
        statsDisplay: getComputedStyle(document.querySelector(".admin-brand-stats")).display,
        statsGap: getComputedStyle(document.querySelector(".admin-brand-stats")).gap,
        stylesheet: Array.from(document.styleSheets).some(
            sheet => sheet.href && /\/static\/css\/admin(?:\.[a-f0-9]+)?\.css$/.test(new URL(sheet.href).pathname),
        ),
    }));
    await check(computed.brandingDisplay === "flex", "admin: custom branding stylesheet was not applied");
    await check(computed.statsDisplay === "flex", "admin: statistics layout stylesheet was not applied");
    await check(computed.stylesheet, "admin: admin.css was not loaded");
    await page.screenshot({ path: outputDir + "/admin-index.png", fullPage: false });
    const graduateLink = page.locator('#nav-sidebar a[href*="/admin/halloffame/graduate/"]').first();
    await check(await graduateLink.count() === 1, "admin: Graduate model link is missing");
    await graduateLink.click();
    await page.waitForURL(url => url.pathname.includes("/admin/halloffame/graduate/"));
    await check(await page.locator("#changelist").count() === 1, "admin: graduate changelist did not render");
    await page.screenshot({ path: outputDir + "/admin-graduates.png", fullPage: false });
    await check(pageErrors.length === 0, "admin: browser errors: " + pageErrors.join(" | "));
    await context.close();
    return { label: "admin-branding-and-graduate-changelist", status: "passed", computed };
}

async function testCalendarInteractions() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    await page.goto(baseURL + "/events/calendar/", { waitUntil: "domcontentloaded" });
    const calendarWidths = [];
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const metrics = await page.evaluate(() => {
            const rect = selector => {
                const element = document.querySelector(selector);
                const r = element?.getBoundingClientRect();
                return r ? { left: r.left, right: r.right, width: r.width } : null;
            };
            return {
                viewport: document.documentElement.clientWidth,
                document: document.documentElement.scrollWidth,
                calendar: rect(".calendar-visual"),
                days: rect(".calendar-grid[aria-label='Дни месяца']"),
            };
        });
        await check(metrics.document <= width + 1,
            "Calendar: horizontal overflow at " + width + "px: " + JSON.stringify(metrics));
        for (const [label, box] of Object.entries({ calendar: metrics.calendar, days: metrics.days })) {
            if (box) await check(box.left >= -1 && box.right <= width + 1,
                "Calendar: " + label + " exceeds viewport at " + width + "px: " + JSON.stringify(metrics));
        }
        calendarWidths.push({ width, ...metrics });
        if (width === 390) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/calendar-mobile.png", fullPage: true }); }
        if (width === 1440) { await revealForVisualCapture(page); await page.screenshot({ path: outputDir + "/calendar-desktop.png", fullPage: true }); }
    }
    const eventCards = page.locator(".calendar-event-list .calendar-event-card");
    if (await eventCards.count() === 1) {
        const cardGeometry = await eventCards.first().evaluate(element => {
            const card = element.getBoundingClientRect();
            const grid = element.parentElement.getBoundingClientRect();
            return { cardWidth: card.width, centerOffset: Math.abs((card.left + card.right) / 2 - (grid.left + grid.right) / 2) };
        });
        await check(cardGeometry.cardWidth <= 561 && cardGeometry.centerOffset <= 2,
            "Calendar: a single event card should be centered and kept to a readable width: "
                + JSON.stringify(cardGeometry));
        const featureGeometry = await eventCards.first().evaluate(element => {
            const card = element.getBoundingClientRect();
            const media = element.querySelector(".calendar-event-media")?.getBoundingClientRect();
            return { cardHeight: card.height, mediaHeight: media?.height ?? 0 };
        });
        await check(featureGeometry.cardHeight <= 480 && featureGeometry.mediaHeight <= 390,
            "Calendar: a single editorial feature must not create excessive empty vertical space: "
                + JSON.stringify(featureGeometry));
    }
    const calendarFallback = await page.locator(".calendar-event-placeholder").first().evaluate(element => {
        const rect = element.getBoundingClientRect();
        const icon = element.querySelector("i")?.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            width: rect.width, height: rect.height,
            iconWidth: icon?.width ?? 0, iconHeight: icon?.height ?? 0,
            background: style.backgroundImage, radius: Number.parseFloat(style.borderTopLeftRadius),
        };
    });
    await check(calendarFallback.width > 0 && calendarFallback.height >= 200
        && calendarFallback.iconWidth >= 64 && calendarFallback.iconHeight >= 64
        && calendarFallback.background.includes("linear-gradient") && calendarFallback.radius >= 14,
        "Calendar: missing event photography must use the branded visual fallback, not an empty block: "
            + JSON.stringify(calendarFallback));
    const month = page.locator('[data-calendar-action="select-month"]').first();
    const monthValue = await month.getAttribute("data-month");
    await check(await month.evaluate(element => element.tagName) === "BUTTON",
        "Calendar: month selectors must be native buttons");
    await check(Boolean(await month.getAttribute("aria-label")) && await month.getAttribute("aria-pressed") !== null,
        "Calendar: month selector is missing its accessible state");
    await month.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(url => url.pathname.includes("/month/" + monthValue + "/"));
    const selectedMonth = page.locator('[data-calendar-action="select-month"][aria-pressed="true"]');
    await check(await selectedMonth.count() === 1,
        "Calendar: selected month must expose aria-pressed=true");
    const day = page.locator('[data-calendar-action="select-day"]').first();
    await check(await day.evaluate(element => element.tagName) === "BUTTON",
        "Calendar: day selectors must be native buttons");
    await check(Boolean(await day.getAttribute("aria-label")) && await day.getAttribute("aria-pressed") !== null,
        "Calendar: day selector is missing its accessible label or state");
    await day.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(url => /\/day\/\d+\//.test(url.pathname));
    await check(await page.locator('[data-calendar-action="select-day"][aria-pressed="true"]').count() === 1,
        "Calendar: selected day must expose aria-pressed=true");
    await page.locator('[data-calendar-action="reset"]').click();
    await page.waitForURL(url => url.pathname === "/events/calendar/");
    await context.close();
    return { label: "calendar-controls-responsive-and-keyboard", status: "passed", calendarWidths };
}

async function testMobileNavigation() {
    const context = await browserInstance.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/", { waitUntil: "domcontentloaded" });

    const toggle = page.getByRole("button", { name: "Открыть меню" });
    const menu = page.locator("#site-navigation");
    await check(await toggle.isVisible(), "mobile navigation: burger button is not visible");
    await check(!(await menu.isVisible()), "mobile navigation: menu should start closed");
    // Opening and closing in one task must not leave a stale RAF focusing hidden content.
    await toggle.evaluate(element => {
        element.click();
        element.click();
    });
    await page.waitForTimeout(0);
    await check(await menu.isHidden(), "mobile navigation: rapid toggle did not leave the menu closed");
    await check(await toggle.evaluate(element => element === document.activeElement),
        "mobile navigation: stale open callback focused a link after rapid close");

    await toggle.click();
    await check(await page.locator(".burger-menu").getAttribute("aria-expanded") === "true",
        "mobile navigation: expanded state was not updated");
    await check(await menu.isVisible(), "mobile navigation: menu did not open");
    await page.screenshot({ path: outputDir + "/mobile-navigation-open.png", fullPage: false });
    await check(await page.locator("body").evaluate(element => element.classList.contains("mobile-menu-open")),
        "mobile navigation: page scrolling was not locked");
    await check(await menu.locator("a").first().evaluate(element => element === document.activeElement),
        "mobile navigation: focus was not moved into the menu");
    await page.keyboard.press("Shift+Tab");
    await check(await menu.locator("a").last().evaluate(element => element === document.activeElement),
        "mobile navigation: Shift+Tab escaped the menu from its first link");
    await page.keyboard.press("Tab");
    await check(await menu.locator("a").first().evaluate(element => element === document.activeElement),
        "mobile navigation: Tab did not wrap from the last link to the first");
    await page.keyboard.press("Escape");
    await check(await menu.isHidden(), "mobile navigation: Escape did not close the menu");
    await check(await toggle.evaluate(element => element === document.activeElement),
        "mobile navigation: focus was not restored to burger");
    await check(!(await page.locator("body").evaluate(element => element.classList.contains("mobile-menu-open"))),
        "mobile navigation: page scrolling remained locked after close");

    await toggle.click();
    await page.locator(".mobile-menu-backdrop").click({ position: { x: 8, y: 8 } });
    await check(await menu.isHidden(), "mobile navigation: backdrop click did not close the menu");
    await toggle.click();
    await menu.getByRole("link", { name: "Образование" }).click();
    await page.waitForURL("**/plan/");
    await check(await menu.isHidden(), "mobile navigation: selecting a link did not close the menu");
    await check(pageErrors.length === 0, "mobile navigation: browser errors: " + pageErrors.join(" | "));
    await context.close();

    const desktopContext = await browserInstance.newContext({ viewport: { width: 1280, height: 900 } });
    const desktopPage = await desktopContext.newPage();
    await desktopPage.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
    await check(!(await desktopPage.locator(".burger-menu").isVisible()),
        "desktop navigation: burger should not be visible");
    await check(await desktopPage.locator("#site-navigation a:visible").count() === 8,
        "desktop navigation: all eight links should remain visible");
    await desktopContext.close();
    return { label: "mobile-navigation", status: "passed", mobileViewport: "390x844", desktopViewport: "1280x900" };
}

async function testSiteMotionSystem() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const legacyRequests = [];
    page.on("request", request => {
        if (/animate\.css|wow\.min\.js/i.test(request.url())) legacyRequests.push(request.url());
    });
    const response = await page.goto(baseURL + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
    await check(Boolean(response) && response.status() < 400, "site motion: homepage failed to load");
    await page.waitForFunction(() => document.documentElement.classList.contains("site-motion-ready"));
    const initial = await page.evaluate(() => {
        const header = document.querySelector("nav.site-header");
        return {
            revealCount: document.querySelectorAll("[data-site-reveal]").length,
            revealedCount: document.querySelectorAll("[data-site-reveal].is-revealed").length,
            legacyClasses: document.querySelectorAll(".wow, .animate__animated").length,
            headerAnimation: getComputedStyle(header).animationName,
            headerSheenAnimation: getComputedStyle(header, "::before").animationName,
            headerSheenDuration: getComputedStyle(header, "::before").animationDuration,
            revealDelay: getComputedStyle(document.querySelector("[data-site-reveal]")).transitionDelay,
        };
    });
    await check(initial.revealCount >= 8, "site motion: expected meaningful page-section reveal coverage");
    await check(initial.legacyClasses === 0, "site motion: legacy animation classes remain in the homepage");
    await check(initial.headerAnimation === "none" && initial.headerSheenAnimation === "editorial-header-sheen",
        "site motion: navigation should use only the subtle branded light-sheen animation");
    await check(Number.parseFloat(initial.headerSheenDuration) >= 20,
        "site motion: header sheen must remain slow and unobtrusive");
    const revealDuration = await page.locator("[data-site-reveal]").first().evaluate(element =>
        getComputedStyle(element).transitionDuration.split(",").map(value => Number.parseFloat(value) * 1000));
    await check(revealDuration.every(value => value > 0 && value <= 360),
        "site motion: section reveals must stay responsive rather than sluggish: " + JSON.stringify(revealDuration));
    await check(initial.revealDelay.split(",").every(value => Number.parseFloat(value) >= 0),
        "site motion: reveal staggering must use a non-negative, explicit delay");
    const revealItems = await page.locator("[data-site-reveal]").all();
    for (const item of revealItems) {
        await item.scrollIntoViewIfNeeded();
        await page.waitForTimeout(90);
        await check(await item.evaluate(element => element.classList.contains("is-revealed")),
            "site motion: a section did not reveal when it entered the viewport");
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await check(legacyRequests.length === 0, "site motion: legacy animation libraries were requested");
    await context.close();

    const reducedContext = await browserInstance.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
    });
    const reducedPage = await reducedContext.newPage();
    const reducedResponse = await reducedPage.goto(baseURL + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
    await check(Boolean(reducedResponse) && reducedResponse.status() < 400, "site motion: reduced-motion homepage failed to load");
    const reduced = await reducedPage.locator("[data-site-reveal]").first().evaluate(element => ({
        opacity: getComputedStyle(element).opacity,
        transform: getComputedStyle(element).transform,
        transitionDuration: getComputedStyle(element).transitionDuration,
        headerSheenDuration: getComputedStyle(document.querySelector("nav.site-header"), "::before").animationDuration,
        hidden: element.getBoundingClientRect().width === 0,
    }));
    await check(reduced.opacity === "1" && reduced.transform === "none",
        "site motion: reduced-motion content must remain immediately visible: " + JSON.stringify(reduced));
    await check(reduced.transitionDuration.split(",").every(value => Number.parseFloat(value) === 0),
        "site motion: reduced-motion transitions must be disabled: " + JSON.stringify(reduced));
    await check(reduced.headerSheenDuration.split(",").every(value => Number.parseFloat(value) === 0),
        "site motion: decorative header sheen must stop for reduced-motion users: " + JSON.stringify(reduced));
    await reducedContext.close();
    return { label: "site-motion-system", status: "passed", revealCoverage: initial.revealCount, reducedMotion: "passed" };
}

async function testHomepageCarousel() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/", { waitUntil: "domcontentloaded" });

    const browserErrors = [];
    page.on("console", message => {
        if (message.type() === "error") browserErrors.push(message.text());
    });
    await page.waitForFunction(
        () => Boolean(window.Alpine) && typeof window.homepageCarousel === "function",
        null,
        { timeout: 10000 },
    );
    const track = page.locator(".homepage-carousel-track");
    const expectedSlideCount = await page.locator("#homepage-carousel-data").evaluate(
        node => JSON.parse(node.textContent).length,
    );
    await check(expectedSlideCount > 0, "homepage carousel: no active CMS or fallback slides are configured");
    const carousel = page.locator("#targetSection .homepage-carousel-shell");
    const region = page.getByRole("region", { name: "Фотогалерея кафедры" });
    await page.evaluate(() => {
        document.querySelectorAll("[data-site-reveal]").forEach(element => {
            element.classList.add("is-revealed");
            element.style.removeProperty("visibility");
        });
    });
    await region.waitFor({ state: "visible", timeout: 10000 });
    const slides = region.locator("[data-carousel-slide]");
    const dots = page.locator(".homepage-carousel-dots button");
    const activeDot = () => page.locator(".homepage-carousel-dots button.is-active");

    await page.waitForFunction(expected => {
        const shell = document.querySelector(".homepage-carousel-shell");
        const component = shell?._x_dataStack?.[0];
        const renderedTrack = document.querySelector(".homepage-carousel-track");
        const renderedDots = document.querySelectorAll(".homepage-carousel-dots button");
        return component
            && component.items?.length === expected
            && renderedTrack
            && renderedTrack.querySelectorAll("[data-carousel-slide]").length === expected
            && renderedDots.length === expected;
    }, expectedSlideCount, { timeout: 15000 }).catch(async () => {
        const diagnostics = await page.evaluate(() => {
            const shell = document.querySelector(".homepage-carousel-shell");
            return {
                alpine: Boolean(window.Alpine),
                componentFactory: typeof window.homepageCarousel,
                componentInitialized: Boolean(shell?._x_dataStack?.length),
                componentItems: shell?._x_dataStack?.[0]?.items?.length ?? null,
                trackPresent: Boolean(document.querySelector(".homepage-carousel-track")),
            };
        });
        throw new Error("homepage carousel did not initialize: " + JSON.stringify(diagnostics)
            + "; browser errors: " + browserErrors.join(" | "));
    });
    const renderedSlideCount = await slides.count();
    const renderedDotCount = await dots.count();
    const configuredSources = await page.locator("#homepage-carousel-data").evaluate(
        node => JSON.parse(node.textContent).map(item => item.src),
    );
    await check(renderedSlideCount === expectedSlideCount,
        "homepage carousel: expected " + expectedSlideCount + " slides, rendered " + renderedSlideCount
        + "; configured sources: " + configuredSources.join(", "));
    await check(renderedDotCount === expectedSlideCount,
        "homepage carousel: expected " + expectedSlideCount + " indicators, rendered " + renderedDotCount);
    await check(await region.getAttribute("aria-roledescription") === "carousel",
        "homepage carousel: accessible carousel role description is missing");
    await check(await slides.first().getAttribute("aria-label") === `Слайд 1 из ${expectedSlideCount}`,
        "homepage carousel: slide position is not announced");
    await check(await activeDot().getAttribute("aria-current") === "true",
        "homepage carousel: first indicator should be active");
    await check(await page.locator(".homepage-carousel-rotation").count() === 0,
        "homepage carousel: obsolete stop/start control must not be rendered");

    if (expectedSlideCount > 1) {
        const transitionState = await track.evaluate(element => {
            const style = getComputedStyle(element);
            return { property: style.transitionProperty, duration: style.transitionDuration };
        });
        await check(transitionState.property.includes("transform")
            && transitionState.duration.split(",").some(value => parseFloat(value) >= .25),
        "homepage carousel: slide track has no visible transition: " + JSON.stringify(transitionState));
        await page.getByRole("button", { name: "Следующий слайд" }).click();
        await check(await activeDot().getAttribute("aria-label") === "Перейти к слайду 2",
            "homepage carousel: next button did not advance");
        const targetSlide = Math.min(5, expectedSlideCount);
        await dots.nth(targetSlide - 1).click();
        await check(await activeDot().getAttribute("aria-label") === `Перейти к слайду ${targetSlide}`,
            "homepage carousel: indicator did not navigate to requested slide");
        await page.getByRole("button", { name: "Предыдущий слайд" }).click();
        await check(await activeDot().getAttribute("aria-label") === `Перейти к слайду ${targetSlide - 1}`,
            "homepage carousel: previous button did not move backwards");
    }

    const carouselImages = track.locator("img");
    await check(await carouselImages.count() === expectedSlideCount,
        "homepage carousel: every slide must render its image element");
    await check(await carouselImages.evaluateAll(nodes => nodes.every(node => Boolean(node.alt))),
        "homepage carousel: every slide must have descriptive alt text");
    await page.waitForFunction(() => {
        const image = document.querySelector(".homepage-carousel-track img");
        return image && image.complete && image.naturalWidth > 0;
    }, null, { timeout: 10000 }).catch(() => {
        throw new Error("homepage carousel: first image did not finish loading successfully");
    });

    const state = () => carousel.evaluate(element => {
        const data = window.Alpine.$data(element);
        return { active: data.active, intervalId: data.intervalId, reasons: Array.from(data.pauseReasons) };
    });
    if (expectedSlideCount > 1) {
    await page.evaluate(() => document.activeElement?.blur());
    await page.mouse.move(5, 5);
    await page.waitForFunction(() => {
        const root = document.querySelector("#targetSection .homepage-carousel-shell");
        const data = root && window.Alpine && window.Alpine.$data(root);
        return data && data.intervalId !== null;
    });
    let timer = await state();
    await check(timer.intervalId !== null, "homepage carousel: autoplay timer was not initialized");
    const beforeAutoAdvance = timer.active;
    await page.waitForFunction(previous => {
        const root = document.querySelector("#targetSection .homepage-carousel-shell");
        const data = root && window.Alpine && window.Alpine.$data(root);
        return data && data.active !== previous;
    }, beforeAutoAdvance, { timeout: 8500 });
    await check(await region.getAttribute("aria-live") === "off",
        "homepage carousel: live region should remain quiet during autoplay");
    const carouselGeometry = await page.evaluate(() => {
        const viewport = document.querySelector(".homepage-carousel-viewport");
        const navs = Array.from(document.querySelectorAll(".homepage-carousel-nav"));
        const dots = document.querySelector(".homepage-carousel-dots");
        const active = document.querySelector(".homepage-carousel-dots button.is-active");
        if (!viewport || !dots || !active) return null;
        const viewportRect = viewport.getBoundingClientRect();
        const dotRect = dots.getBoundingClientRect();
        const activeStyle = getComputedStyle(active, "::before");
        return {
            viewportHeight: viewportRect.height,
            navs: navs.map(node => {
                const rect = node.getBoundingClientRect();
                const style = getComputedStyle(node);
                return { top: rect.top - viewportRect.top, bottom: viewportRect.bottom - rect.bottom,
                    height: rect.height, transform: style.transform };
            }),
            dotsWidth: dotRect.width,
            activeDotWidth: activeStyle.width,
            activeDotHeight: activeStyle.height,
        };
    });
    await check(Boolean(carouselGeometry)
        && carouselGeometry.navs.length === 2
        && carouselGeometry.navs.every(nav => nav.top <= 1 && nav.bottom <= 1
            && nav.height >= carouselGeometry.viewportHeight - 2 && nav.transform === "none")
        && carouselGeometry.dotsWidth <= 260
        && parseFloat(carouselGeometry.activeDotWidth) <= 18
        && parseFloat(carouselGeometry.activeDotHeight) <= 6,
    "homepage carousel: side controls or indicators do not match the compact full-height design: "
        + JSON.stringify(carouselGeometry));

    await carousel.dispatchEvent("mouseenter");
    timer = await state();
    await check(timer.intervalId === null && timer.reasons.includes("hover"),
        "homepage carousel: hover did not pause autoplay");
    await carousel.dispatchEvent("mouseleave");
    timer = await state();
    await check(timer.intervalId !== null && !timer.reasons.includes("hover"),
        "homepage carousel: autoplay did not resume after hover");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => {
        const root = document.querySelector("#targetSection .homepage-carousel-shell");
        const data = root && window.Alpine && window.Alpine.$data(root);
        return data && data.intervalId === null && data.pauseReasons.has("reduced-motion");
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction(() => {
        const root = document.querySelector("#targetSection .homepage-carousel-shell");
        const data = root && window.Alpine && window.Alpine.$data(root);
        return data && data.intervalId !== null && !data.pauseReasons.has("reduced-motion");
    });

    }
    await check(pageErrors.length === 0,
        "homepage carousel: browser errors: " + pageErrors.join(" | "));
    await page.screenshot({ path: outputDir + "/homepage-carousel-desktop.png", fullPage: false });
    await context.close();

    const mobileContext = await browserInstance.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileContext.newPage();
    await mobilePage.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
    await revealForVisualCapture(mobilePage);
    await mobilePage.waitForFunction(() =>
        document.querySelectorAll(".homepage-carousel-track [data-carousel-slide]").length > 0,
    );
    const mobileSlideCount = await mobilePage.locator("#homepage-carousel-data").evaluate(
        node => JSON.parse(node.textContent).length,
    );
    await check(mobileSlideCount === expectedSlideCount,
        "homepage carousel: desktop and mobile configured slide counts differ");
    const mobileTrack = mobilePage.locator(".homepage-carousel-track");
    await mobileTrack.scrollIntoViewIfNeeded();
    await mobilePage.waitForFunction(() => {
        const images = Array.from(document.querySelectorAll(".homepage-carousel-slide img"));
        return images.some(image => image.complete && image.naturalWidth > 0);
    }, null, { timeout: 15000 });
    const mobileMetrics = await mobileTrack.evaluate(element => {
        const carouselViewport = element.closest(".homepage-carousel-viewport");
        return {
            pageViewport: document.documentElement.clientWidth,
            carouselViewport: carouselViewport?.getBoundingClientRect().width ?? 0,
            track: element.getBoundingClientRect().width,
            scrollWidth: document.documentElement.scrollWidth,
        };
    });
    await check(mobileMetrics.scrollWidth <= mobileMetrics.pageViewport + 1,
        "homepage carousel: mobile layout causes horizontal page overflow");
    await check(mobileMetrics.carouselViewport > 0
        && Math.abs(mobileMetrics.track - mobileMetrics.carouselViewport) < 2,
        "homepage carousel: track width does not match its carousel viewport");
    await mobilePage.screenshot({ path: outputDir + "/homepage-carousel-mobile.png", fullPage: false });
    await mobileContext.close();
    return { label: "homepage-carousel", status: "passed", slides: expectedSlideCount, autoplay: expectedSlideCount > 1 ? "6.5s" : "not applicable (single slide)", mobile: "passed" };
}

async function testHomepageResponsiveBreakpoints() {
    const widths = [320, 360, 390, 430, 640, 768, 1024, 1440];
    const results = [];

    for (const width of widths) {
        const context = await browserInstance.newContext({
            viewport: { width, height: 900 },
        });
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(error.message));
        await page.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() =>
            Boolean(document.querySelector(".homepage-format-band"))
            && Boolean(document.querySelector("#places-block"))
            && Boolean(document.querySelector("#location-block")),
        );

        await page.locator(".homepage-hero-visual img").waitFor({ state: "visible" });
        await page.waitForFunction(() => {
            const image = document.querySelector(".homepage-hero-visual img");
            return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0;
        }, null, { timeout: 10000 });
        const heroText = (await page.locator(".homepage-hero").textContent()).replace(/\s+/g, " ").trim();
        await check(heroText.includes("Программа магистратуры по направлению 21.04.01 Нефтегазовое дело")
            && heroText.includes("Инжиниринг геологоразведки и разработки газовых месторождений")
            && heroText.includes("На базе ФГБОУ ВО «Тюменский индустриальный университет»")
            && heroText.includes("2 года") && heroText.includes("очная"),
        "homepage hero: programme details do not match the approved copy: " + heroText);
        const heroImageFit = await page.locator(".homepage-hero-visual img").evaluate(image => ({
            objectFit: getComputedStyle(image).objectFit,
            naturalWidth: image.naturalWidth,
            renderedHeight: image.getBoundingClientRect().height,
        }));
        const heroFacts = await page.locator(".homepage-hero-facts").evaluate(element => {
            const widths = Array.from(element.children).map(child => child.getBoundingClientRect().width);
            return {
                count: element.children.length,
                display: getComputedStyle(element).display,
                widths,
                widthDifference: widths.length === 2 ? Math.abs(widths[0] - widths[1]) : null,
            };
        });
        await check(heroFacts.count === 2 && heroFacts.display === "flex" && heroFacts.widthDifference <= 2,
            "homepage hero: the two programme facts must form a balanced two-column row: " + JSON.stringify(heroFacts));
        await check(heroImageFit.objectFit === "cover" && heroImageFit.naturalWidth > 0
            && heroImageFit.renderedHeight > 0,
        "homepage hero: the editorial cover image must load and fill its frame: " + JSON.stringify(heroImageFit));
        const heroGeometry = await page.locator(".homepage-hero").evaluate(element => {
            const hero = element.getBoundingClientRect();
            const title = element.querySelector(".homepage-hero-title");
            const titleRect = title.getBoundingClientRect();
            const copy = element.querySelector(".homepage-hero-copy").getBoundingClientRect();
            const header = document.querySelector(".site-header")?.getBoundingClientRect();
            return {
                height: hero.height,
                width: hero.width,
                top: hero.top,
                radius: getComputedStyle(element).borderRadius,
                headerBottom: header?.bottom ?? 0,
                titleWidth: title.clientWidth,
                titleScrollWidth: title.scrollWidth,
                titleLeft: titleRect.left - copy.left,
                titleRight: titleRect.right - copy.left,
                copyWidth: copy.width,
                titleTop: titleRect.top - hero.top,
                titleBottom: titleRect.bottom - hero.top,
                copyLeft: copy.left - hero.left,
                copyRight: copy.right - hero.left,
            };
        });
        const heroHeightLimit = width >= 1024 ? 660 : width >= 641 ? 700 : 760;
        await check(heroGeometry.height <= heroHeightLimit,
            "homepage hero: first screen is taller than the editorial layout allows at " + width + "px: "
                + JSON.stringify(heroGeometry));
        if (width <= 640) {
            await check(heroGeometry.top >= heroGeometry.headerBottom + 8
                && parseFloat(heroGeometry.radius) >= 18,
                "homepage hero: mobile hero must sit below the fixed header and keep all four rounded corners: "
                    + JSON.stringify(heroGeometry));
        }
        await check(heroGeometry.titleScrollWidth <= heroGeometry.titleWidth + 1
            && heroGeometry.titleLeft >= -1 && heroGeometry.titleRight <= heroGeometry.copyWidth + 1
            && heroGeometry.titleTop >= -1 && heroGeometry.titleBottom <= heroGeometry.height + 1
            && heroGeometry.copyLeft >= -1 && heroGeometry.copyRight <= heroGeometry.width + 1,
        "homepage hero: title or copy escapes its frame at " + width + "px: " + JSON.stringify(heroGeometry));
        const heroAction = page.locator(".homepage-hero-link");
        const heroActionDefault = await heroAction.evaluate(element => ({
            color: getComputedStyle(element).color,
            background: getComputedStyle(element).backgroundColor,
            arrow: getComputedStyle(element, "::after").content,
        }));
        await heroAction.scrollIntoViewIfNeeded();
        await heroAction.hover({ force: true });
        await page.waitForFunction(() => {
            const element = document.querySelector(".homepage-hero-link");
            if (!element || !element.matches(":hover")) return false;
            const style = getComputedStyle(element);
            const color = style.color.match(/[\d.]+/g)?.map(Number);
            const background = style.backgroundColor.match(/[\d.]+/g)?.map(Number);
            return color?.length === 3 && background?.length === 3
                && color.every(channel => channel >= 250)
                && background[2] > background[0] * 1.4
                && background[2] > background[1] * 1.2;
        }, null, { timeout: 5000 }).catch(async error => {
            const actual = await heroAction.evaluate(element => ({
                hovered: element.matches(":hover"),
                color: getComputedStyle(element).color,
                background: getComputedStyle(element).backgroundColor,
                viewport: { width: innerWidth, height: innerHeight },
                rect: (() => { const r = element.getBoundingClientRect(); return { x:r.x,y:r.y,width:r.width,height:r.height }; })(),
            }));
            throw new Error("homepage hero action did not reach its high-contrast hover state: "
                + JSON.stringify(actual) + " | " + error.message);
        });
        const heroActionHover = await heroAction.evaluate(element => {
            const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
            const luminance = channels => {
                const linear = channels.map(channel => {
                    const value = channel / 255;
                    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
                });
                return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
            };
            const foreground = rgb(getComputedStyle(element).color);
            const background = rgb(getComputedStyle(element).backgroundColor);
            const light = Math.max(luminance(foreground), luminance(background));
            const dark = Math.min(luminance(foreground), luminance(background));
            return {
                color: getComputedStyle(element).color,
                background: getComputedStyle(element).backgroundColor,
                contrast: (light + .05) / (dark + .05),
                arrow: getComputedStyle(element, "::after").content,
            };
        });
        await check(heroActionDefault.color === "rgb(6, 67, 108)"
            && heroActionHover.contrast >= 4.5
            && (heroActionHover.arrow === "none" || heroActionHover.arrow === "normal"),
        "homepage hero action: hover text contrast must meet WCAG AA and the decorative arrow must be absent: "
            + JSON.stringify({heroActionDefault, heroActionHover}));
        await page.mouse.move(0, 0);
        const featureImageStates = await page.locator(".homepage-about-card .feature-image").evaluateAll(images => images.map(image => ({
            loaded: image.complete && image.naturalWidth > 0,
            position: getComputedStyle(image).position,
            opacity: Number(getComputedStyle(image).opacity),
            height: image.getBoundingClientRect().height,
        })));
        await check(featureImageStates.length === 2 && featureImageStates.every(image =>
            image.loaded && image.position === "absolute" && image.opacity >= .18 && image.height > 100),
        "homepage about: both feature photos must load as full-card photographic backgrounds at every breakpoint: "
            + JSON.stringify({ width, featureImageStates }));
        const taskMarkerDisplay = await page.locator(".homepage-task-item").first().evaluate(element =>
            getComputedStyle(element, "::before").display);
        await check(taskMarkerDisplay === "none",
            "homepage tasks: legacy numbered markers must not leak into the editorial task grid");
        const brand = await page.locator(".brand-collaboration").evaluate(element => ({
            gazprom: element.querySelector('img[alt*="Газпром"]')?.getAttribute("src"),
            tiu: element.querySelector('img[alt*="ТИУ"]')?.getAttribute("src"),
            separator: element.querySelector(".brand-collaboration-x")?.textContent.trim(),
            gazpromLoaded: element.querySelector('img[alt*="Газпром"]')?.complete
                && element.querySelector('img[alt*="Газпром"]')?.naturalWidth > 0,
        }));
        await check(Boolean(brand.gazprom?.includes("gazprom-logo"))
            && Boolean(brand.tiu?.includes("logo-tiu")) && brand.separator === "×" && brand.gazpromLoaded,
        "navbar collaboration marks must use the SVG Gazprom logo, TIU logo and styled separator: "
            + JSON.stringify(brand));
        const collaborationGeometry = await page.locator(".brand-collaboration").evaluate(element => {
            const brandRect = element.getBoundingClientRect();
            const separator = element.querySelector(".brand-collaboration-x");
            const gazpromSurface = element.querySelector(".brand-logo-surface-gazprom");
            const burger = document.querySelector(".burger-menu")?.getBoundingClientRect();
            const nav = document.querySelector("#site-navigation");
            const navRect = nav.getBoundingClientRect();
            return {
                gap: navRect.left - brandRect.right,
                mobileGap: burger ? burger.left - brandRect.right : null,
                menuVisible: getComputedStyle(nav).display !== "none"
                    && getComputedStyle(nav).visibility !== "hidden",
                separatorBackground: getComputedStyle(separator).backgroundColor,
                separatorRadius: getComputedStyle(separator).borderRadius,
                separatorBefore: getComputedStyle(separator, "::before").content,
                separatorAfter: getComputedStyle(separator, "::after").content,
                gazpromBackground: getComputedStyle(gazpromSurface).backgroundColor,
                gazpromBorder: getComputedStyle(gazpromSurface).borderTopWidth,
                tiuBackground: getComputedStyle(element.querySelector(".brand-logo-surface-tiu")).backgroundColor,
                tiuBorder: getComputedStyle(element.querySelector(".brand-logo-surface-tiu")).borderTopWidth,
            };
        });
        const lockupSurfaceIsClean = collaborationGeometry.separatorBackground === "rgba(0, 0, 0, 0)"
            && collaborationGeometry.separatorRadius === "0px"
            && collaborationGeometry.separatorBefore === "none"
            && collaborationGeometry.separatorAfter === "none"
            && collaborationGeometry.gazpromBackground === "rgb(255, 255, 255)"
            && collaborationGeometry.gazpromBorder === "1px"
            && collaborationGeometry.tiuBackground === "rgb(255, 255, 255)"
            && collaborationGeometry.tiuBorder === "1px";
        await check(lockupSurfaceIsClean,
            "navbar collaboration lockup must have matching white logo tiles and a clean separator: "
                + JSON.stringify(collaborationGeometry));
        if (width >= 769) {
            await check(collaborationGeometry.gap >= 4 && collaborationGeometry.menuVisible,
                "desktop navbar collaboration lockup overlaps the visible navigation: "
                    + JSON.stringify(collaborationGeometry));
        } else {
            await check(collaborationGeometry.mobileGap >= 4 && !collaborationGeometry.menuVisible,
                "mobile navbar collaboration lockup overlaps the burger or opens the hidden menu: "
                    + JSON.stringify(collaborationGeometry));
        }
        const heroKickerSpacing = await page.locator(".homepage-hero-kicker").evaluate(element => {
            const rect = element.getBoundingClientRect();
            const title = element.parentElement.querySelector(".homepage-hero-title").getBoundingClientRect();
            return { gap: title.top - rect.bottom, marginBottom: getComputedStyle(element).marginBottom };
        });
        await check(heroKickerSpacing.gap >= 12,
            "homepage hero: programme kicker is too close to the degree title: " + JSON.stringify(heroKickerSpacing));
        const footerGazprom = await page.locator(".site-footer-logo-surface-gazprom").evaluate(element => ({
            background: getComputedStyle(element).backgroundColor,
            border: getComputedStyle(element).borderTopWidth,
            loaded: element.querySelector("img")?.complete && element.querySelector("img")?.naturalWidth > 0,
        }));
        await check(footerGazprom.background === "rgb(255, 255, 255)"
            && footerGazprom.border === "1px" && footerGazprom.loaded,
        "footer Gazprom mark must use the transparent SVG on a visible white brand surface: "
            + JSON.stringify(footerGazprom));

        const metrics = await page.evaluate(() => {
            const viewportWidth = document.documentElement.clientWidth;
            const selectors = [
                ".homepage-format-band",
                "#targetSection",
                ".homepage-task-panel",
                ".homepage-schemas",
                ".homepage-seat-grid",
                ".homepage-location-grid",
            ];
            const sections = selectors.map(selector => {
                const element = document.querySelector(selector);
                const rect = element.getBoundingClientRect();
                return {
                    selector,
                    left: Math.round(rect.left * 10) / 10,
                    right: Math.round(rect.right * 10) / 10,
                    width: Math.round(rect.width * 10) / 10,
                    height: Math.round(rect.height * 10) / 10,
                };
            });
            const overflowingElements = Array.from(document.querySelectorAll("body *"))
                .filter(element => !element.closest(".homepage-carousel-track"))
                .map(element => {
                    const rect = element.getBoundingClientRect();
                    return {
                        tag: element.tagName.toLowerCase(),
                        id: element.id || null,
                        className: typeof element.className === "string" ? element.className.slice(0, 100) : null,
                        left: Math.round(rect.left * 10) / 10,
                        right: Math.round(rect.right * 10) / 10,
                        width: Math.round(rect.width * 10) / 10,
                    };
                })
                .filter(element => element.width > 0
                    && (element.left < -1 || element.right > viewportWidth + 1))
                .slice(0, 20);

            return {
                viewportWidth,
                documentScrollWidth: document.documentElement.scrollWidth,
                bodyScrollWidth: document.body.scrollWidth,
                pageOverflow: document.documentElement.scrollWidth > viewportWidth,
                sections,
                overflowingElements,
            };
        });

        const homepageComposition = await page.evaluate(() => {
            const task = document.querySelector(".homepage-task-list");
            const aboutCards = Array.from(document.querySelectorAll(".homepage-about-card"));
            const locationCards = Array.from(document.querySelectorAll(".homepage-location-card"));
            const nav = document.querySelector(".homepage-carousel-nav")?.getBoundingClientRect();
            return {
                taskColumns: task ? getComputedStyle(task).gridTemplateColumns.split(" ").length : 0,
                aboutCardCount: aboutCards.length,
                aboutCardHeights: aboutCards.map(element => Math.round(element.getBoundingClientRect().height)),
                locationCardCount: locationCards.length,
                carouselNavSize: nav ? { width: Math.round(nav.width), height: Math.round(nav.height) } : null,
            };
        });
        await check(homepageComposition.aboutCardCount === 2
            && homepageComposition.aboutCardHeights.every(height => height > 0),
        "homepage editorial cards: both programme information panels must render with measurable geometry: "
            + JSON.stringify(homepageComposition));
        const aboutVisuals = await page.locator(".homepage-about-card").evaluateAll(cards => cards.map(card => {
            const image = card.querySelector(".feature-image");
            const heading = card.querySelector("h3");
            const copy = card.querySelector(".feature-text");
            const imageStyle = getComputedStyle(image);
            const copyStyle = getComputedStyle(copy);
            const cardRect = card.getBoundingClientRect();
            const imageRect = image.getBoundingClientRect();
            return {
                imageLoaded: image.complete && image.naturalWidth > 0,
                imagePosition: imageStyle.position,
                imageAnimation: imageStyle.animationName,
                imageOpacity: Number(imageStyle.opacity),
                imageCoversCard: imageRect.width >= cardRect.width - 2 && imageRect.height >= cardRect.height - 2,
                copyBlur: copyStyle.backdropFilter || copyStyle.webkitBackdropFilter,
                copyColor: copyStyle.color,
                copyBackground: copyStyle.backgroundColor,
                imageFilter: imageStyle.filter,
                imageBlur: Number(imageStyle.filter.match(/blur\\(([\\d.]+)px\\)/)?.[1] || 0),
                headingVisible: heading.getBoundingClientRect().height > 0,
            };
        }));
        await check(aboutVisuals.every(item => item.imageLoaded && item.imagePosition === "absolute"
            && item.imageCoversCard && item.headingVisible && item.copyColor !== "rgb(255, 255, 255)"
            && item.imageBlur >= 3.5
            && (item.imageAnimation !== "none" || window.matchMedia("(prefers-reduced-motion: reduce)").matches)),
        "homepage editorial cards: photographic background, glass content surface or entrance motion regressed: "
            + JSON.stringify(aboutVisuals));
        await check(homepageComposition.locationCardCount === 2,
            "homepage locations: both learning venue panels must remain present");
        await check(homepageComposition.taskColumns === (width <= 760 ? 1 : 2),
            "homepage task list: expected responsive editorial columns at " + width + "px: "
                + JSON.stringify(homepageComposition));
        await check(homepageComposition.carouselNavSize
            && homepageComposition.carouselNavSize.width >= 43
            && homepageComposition.carouselNavSize.height >= 43,
        "homepage carousel: navigation targets are too small: " + JSON.stringify(homepageComposition));
        await check(await page.locator(".homepage-schema-caption").count() === 3, "homepage schemas: all three diagrams must have captions");
        await check(await page.locator(".homepage-location-card").count() === 2, "homepage locations: both learning venues must be rendered");
        await check(await page.locator("#location-block iframe[title]").count() === 1, "homepage locations: map iframe needs an accessible title");
        await check(!metrics.pageOverflow,
            "homepage responsive layout: horizontal overflow at " + width + "px: " + JSON.stringify(metrics));
        await check(metrics.sections.every(section => section.width > 0
            && section.left >= -1 && section.right <= metrics.viewportWidth + 1),
        "homepage responsive layout: a primary section exceeds the viewport at "
            + width + "px: " + JSON.stringify(metrics));
        await page.emulateMedia({ reducedMotion: "reduce" });
        const reducedMotion = await page.locator(".homepage-about-card").first().evaluate(element =>
            getComputedStyle(element).transitionDuration,
        );
        await check(reducedMotion.split(",").every(value => Number.parseFloat(value) === 0),
            "homepage reduced-motion: editorial cards still animate: " + reducedMotion);
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await check(pageErrors.length === 0,
            "homepage responsive layout: browser errors at " + width + "px: " + pageErrors.join(" | "));
        if (width === 390 || width === 1440) {
            await page.locator('img[loading="lazy"]').evaluateAll(images => {
                images.forEach(image => {
                    const source = image.getAttribute("src");
                    image.setAttribute("loading", "eager");
                    if (source) image.setAttribute("src", source);
                });
            });
            await page.waitForFunction(() => {
                const images = Array.from(document.querySelectorAll('img[loading="eager"][src]'));
                return images.length >= 5 && images.every(image => image.complete && image.naturalWidth > 0);
            }, null, { timeout: 10000 });
            const imageMetrics = await page.locator("img[src]").evaluateAll(images => images.map(image => {
                const style = getComputedStyle(image);
                return {
                    src: image.getAttribute("src"),
                    width: image.naturalWidth,
                    height: image.naturalHeight,
                    display: style.display,
                    visibility: style.visibility,
                    opacity: style.opacity,
                    parentClass: image.parentElement?.className || "",
                };
            }));
            console.log("HOMEPAGE_IMAGE_METRICS=" + JSON.stringify(imageMetrics));
            const locationMap = page.locator("#location-block iframe");
            await locationMap.evaluate(frame => frame.setAttribute("loading", "eager"));
            await locationMap.scrollIntoViewIfNeeded();
            await page.waitForTimeout(1800);
            await locationMap.screenshot({
                path: outputDir + (width === 390 ? "/homepage-map-mobile.png" : "/homepage-map-desktop.png"),
            });
            await revealForVisualCapture(page);
            await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
            await page.waitForTimeout(180);
            await page.screenshot({
                path: outputDir + (width === 390 ? "/homepage-full-mobile.png" : "/homepage-full-desktop.png"),
                fullPage: true,
            });
        }
        results.push({ width, ...metrics });
        await context.close();
    }

    await writeFile(
        outputDir + "/homepage-responsive-layout.json",
        JSON.stringify(results, null, 2) + "\\n",
        "utf8",
    );
    return { label: "homepage-responsive-breakpoints", status: "passed", widths, results };
}

async function testHomepageImagePreview() {
    for (const width of [390, 1440]) {
        const context = await browserInstance.newContext({ viewport: { width, height: 844 } });
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(error.message));
        await page.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
        await page.evaluate(() => {
            document.querySelectorAll("[data-site-reveal]").forEach(element => {
                element.classList.add("is-revealed");
            });
            document.querySelectorAll(".mobile-gallery, .mobile-gallery *").forEach(element => {
                element.style.setProperty("visibility", "visible", "important");
                element.style.setProperty("opacity", "1", "important");
                element.style.removeProperty("transform");
            });
        });

        const previewTrigger = page.locator(".mobile-gallery [data-preview-image]").first();
        await page.locator(".mobile-gallery").scrollIntoViewIfNeeded();
        await page.waitForFunction(() => {
            const image = document.querySelector(".mobile-gallery [data-preview-image]");
            return image instanceof HTMLImageElement
                && image.complete
                && image.naturalWidth > 0
                && image.getBoundingClientRect().width > 0;
        }, null, { timeout: 15000 });
        const modal = page.getByRole("dialog", { name: "Предпросмотр изображения" });
        const closeButton = page.getByRole("button", { name: "Закрыть предпросмотр" });
        await previewTrigger.waitFor({ state: "visible" });
        await check(await previewTrigger.getAttribute("tabindex") === "0",
            "homepage image preview: thumbnail is not keyboard focusable");
        await previewTrigger.focus();
        await page.keyboard.press("Enter");
        await modal.waitFor({ state: "visible" });
        await check(await modal.getAttribute("aria-hidden") === "false",
            "homepage image preview: dialog did not expose its open state");
        await check(await closeButton.isVisible(),
            "homepage image preview: close button is hidden at " + width + "px");
        await check(await closeButton.evaluate(element => document.activeElement === element),
            "homepage image preview: focus was not moved to the close button");
        await check(await page.locator("body").evaluate(element => element.classList.contains("no-scroll")),
            "homepage image preview: background scrolling was not locked");

        const nextImageSrc = await page.locator(".mobile-gallery [data-preview-image]").nth(1)
            .evaluate(element => element.currentSrc || element.src);
        await page.keyboard.press("ArrowRight");
        await check(await page.locator("#previewImage").evaluate(element => element.src) === nextImageSrc,
            "homepage image preview: ArrowRight did not switch the image");
        await page.keyboard.press("Tab");
        await check(await closeButton.evaluate(element => document.activeElement === element),
            "homepage image preview: keyboard focus escaped the dialog");
        if (width === 390) {
            await page.screenshot({ path: outputDir + "/preview-modal-mobile.png" });
        }
        await page.keyboard.press("Escape");
        await modal.waitFor({ state: "hidden" });
        await check(await previewTrigger.evaluate(element => document.activeElement === element),
            "homepage image preview: focus was not restored to the thumbnail after Escape");
        await check(!(await page.locator("body").evaluate(element => element.classList.contains("no-scroll"))),
            "homepage image preview: body scroll lock remained after close");

        await previewTrigger.click();
        await closeButton.click();
        await modal.waitFor({ state: "hidden" });
        await check(await previewTrigger.evaluate(element => document.activeElement === element),
            "homepage image preview: close button did not restore focus");

        await previewTrigger.click();
        await page.locator("#previewModal").click({ position: { x: 5, y: 5 } });
        await modal.waitFor({ state: "hidden" });
        await check(pageErrors.length === 0,
            "homepage image preview: browser errors at " + width + "px: " + pageErrors.join(" | "));
        await context.close();
    }
    return { label: "homepage-image-preview", status: "passed", widths: [390, 1440] };
}


async function testRequestedEditorialCorrections() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));

    await page.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
    const hero = await page.locator(".homepage-hero-layout").evaluate(element => {
        const image = element.querySelector(".homepage-hero-visual img");
        const style = getComputedStyle(image);
        const carousel = document.querySelector("#targetSection");
        return {
            imagePosition: style.position,
            visualPosition: getComputedStyle(element.querySelector(".homepage-hero-visual")).position,
            imageFilter: style.filter,
            heroTextAlign: getComputedStyle(element.querySelector(".homepage-hero-copy")).textAlign,
            heroCopyWidth: Math.round(element.querySelector(".homepage-hero-copy").getBoundingClientRect().width),
            heroBottom: document.querySelector(".homepage-hero").getBoundingClientRect().bottom,
            carouselTop: carousel.getBoundingClientRect().top,
            cardFilter: getComputedStyle(document.querySelector(".homepage-about-card .feature-image")).filter,
            cardPosition: getComputedStyle(document.querySelector(".homepage-about-card .feature-image")).position,
            heroSurface: getComputedStyle(document.querySelector(".homepage-hero")).backgroundColor,
            cardSurface: getComputedStyle(document.querySelector(".homepage-about-card")).backgroundColor,
            cardText: getComputedStyle(document.querySelector(".homepage-about-card h3")).color,
            sectionWidths: [".homepage-hero", "#targetSection", ".homepage-about-section", ".homepage-carousel-shell"].map(selector => Math.round(document.querySelector(selector)?.getBoundingClientRect().width || 0)),
        };
    });
    await check(hero.visualPosition === "absolute" && hero.imageFilter.includes("blur(3px)"),
        "homepage hero: photograph must be a blurred full-bleed background: " + JSON.stringify(hero));
    await check(hero.heroTextAlign === "left" && hero.heroCopyWidth > 700,
        "homepage hero: programme copy must use a broad left-aligned composition, not a centered narrow column: " + JSON.stringify(hero));
    await check(hero.carouselTop - hero.heroBottom >= 24,
        "homepage carousel: insufficient spacing after the hero: " + JSON.stringify(hero));
    await check(hero.cardPosition === "absolute" && hero.cardFilter.includes("blur(5px)"),
        "homepage about cards: photographs must be blurred background layers: " + JSON.stringify(hero));
    await check(hero.heroSurface === "rgba(0, 0, 0, 0)",
        "homepage hero: the separate opaque backing panel must be removed: " + JSON.stringify(hero));
    await check(hero.cardSurface === "rgb(255, 255, 255)" && hero.cardText !== "rgb(255, 255, 255)",
        "homepage about cards: white surfaces must retain dark readable text: " + JSON.stringify(hero));
    const validWidths = hero.sectionWidths.filter(width => width > 0);
    await check(validWidths.length === 4 && Math.max(...validWidths) - Math.min(...validWidths) <= 2,
        "homepage: major content blocks must share one width: " + JSON.stringify(hero.sectionWidths));
    await page.locator(".homepage-location-panel").evaluate(element => element.scrollIntoView());
    const locationHeading = await page.locator("#homepage-location-title").evaluate(element => ({
        fontSize: parseFloat(getComputedStyle(element).fontSize),
        markerHeight: parseFloat(getComputedStyle(element, "::after").height),
        centered: getComputedStyle(element).textAlign === "center",
    }));
    await check(locationHeading.fontSize >= 28 && locationHeading.markerHeight >= 4 && locationHeading.centered,
        "homepage location panel: heading must have a clear editorial hierarchy: " + JSON.stringify(locationHeading));
    await page.locator(".homepage-about-section").evaluate(element => element.scrollIntoView());
    await page.screenshot({ path: outputDir + "/homepage-hero-background-desktop.png", fullPage: false });

    await page.goto(baseURL + "/events/", { waitUntil: "domcontentloaded" });
    const grid = await page.locator(".news-grid").evaluate(element => {
        const card = element.querySelector(".news-card");
        const media = card?.querySelector(".news-card-media");
        return {
            columns: getComputedStyle(element).gridTemplateColumns.split(" ").length,
            cards: element.querySelectorAll(".news-card").length,
            cardWidths: [...element.querySelectorAll(".news-card")].map(item => Math.round(item.getBoundingClientRect().width)),
            mediaRatio: media ? getComputedStyle(media).aspectRatio : "",
        };
    });
    await check((grid.cards > 0 && grid.columns === 4) || grid.cards === 0,
        "events page: desktop news grid must contain four columns: " + JSON.stringify(grid));
    await check(grid.cards === 0 || grid.cardWidths.every(width => width === grid.cardWidths[0]),
        "events page: news cards have inconsistent widths: " + JSON.stringify(grid));
    await check(grid.cards === 0 || grid.mediaRatio === "4 / 5",
        "events page: card photos must use a taller portrait-oriented frame: " + JSON.stringify(grid));
    if (grid.cards) {
        const card = page.locator(".news-card").first();
        await card.click();
        const modal = page.locator("#modal");
        await modal.waitFor({ state: "visible" });
        const galleryImage = page.locator(".news-modal-gallery img").first();
        if (await galleryImage.count()) {
            const fit = await galleryImage.evaluate(image => getComputedStyle(image).objectFit);
            await check(fit === "contain", "events modal: gallery image must fit without cropping: " + fit);
            const galleryLayout = await page.locator(".news-modal-gallery").evaluate(element => ({
                overflowX: getComputedStyle(element).overflowX,
                flexDirection: getComputedStyle(element).flexDirection,
                panelOverflowY: getComputedStyle(element.closest(".news-modal-panel")).overflowY,
            }));
            await check(galleryLayout.overflowX === "auto" && galleryLayout.flexDirection === "row" && galleryLayout.panelOverflowY === "auto",
                "events modal: gallery must scroll horizontally and dialog content vertically: " + JSON.stringify(galleryLayout));
            await galleryImage.click();
            const viewer = page.locator("#modal-image-full");
            await viewer.waitFor({ state: "visible" });
            const layers = await page.evaluate(() => ({
                viewer: Number.parseInt(getComputedStyle(document.querySelector("#modal-image-full")).zIndex, 10),
                modal: Number.parseInt(getComputedStyle(document.querySelector("#modal")).zIndex, 10),
            }));
            await check(layers.viewer > layers.modal,
                "events image viewer: must render above the news dialog: " + JSON.stringify(layers));
        }
    }

    await page.goto(baseURL + "/plan/", { waitUntil: "domcontentloaded" });
    const software = await page.locator(".software-library").evaluate(element => ({
        top: element.getBoundingClientRect().top,
        margin: parseFloat(getComputedStyle(element).marginTop),
    }));
    await check(software.margin >= 48,
        "curriculum software section: insufficient separation from preceding content: " + JSON.stringify(software));

    await page.goto(baseURL + "/achievements/", { waitUntil: "domcontentloaded" });
    const achievement = await page.locator(".achievement-student-slider").evaluate(element => {
        const image = element.querySelector(".achievements-slide img");
        const frame = element.querySelector(".achievements-slide");
        return {
            fit: image ? getComputedStyle(image).objectFit : "",
            imageWidth: image?.getBoundingClientRect().width || 0,
            frameWidth: frame?.getBoundingClientRect().width || 0,
            imageHeight: image?.getBoundingClientRect().height || 0,
            frameHeight: frame?.getBoundingClientRect().height || 0,
        };
    });
    await check(achievement.fit === "contain",
        "achievements carousel: portrait photos must fit fully: " + JSON.stringify(achievement));
    const periodSwitch = await page.locator(".achievements-period-tabs").evaluate(element => ({
        centered: Math.abs((element.getBoundingClientRect().left + element.getBoundingClientRect().right) / 2 - innerWidth / 2) < 3,
        width: element.getBoundingClientRect().width,
        selected: element.querySelector('[aria-selected="true"]')?.textContent.trim(),
        sliderSurface: getComputedStyle(element).borderRadius,
    }));
    await check(periodSwitch.centered && periodSwitch.width >= 400 && periodSwitch.selected,
        "achievements period switch: iOS-style period control must be centered and prominent: " + JSON.stringify(periodSwitch));
    const achievementCarousel = page.locator("[data-achievements-carousel]");
    const firstSlide = await achievementCarousel.locator("[data-achievements-image]").getAttribute("src");
    await achievementCarousel.locator("[data-achievements-next]").click();
    await page.waitForFunction(previous => document.querySelector("[data-achievements-image]")?.getAttribute("src") !== previous, firstSlide);
    const secondSlide = await achievementCarousel.locator("[data-achievements-image]").getAttribute("src");
    await check(firstSlide !== secondSlide, "achievements carousel: next control did not change the active photo");
    await achievementCarousel.locator("[data-achievements-dot='4']").click();
    await check((await achievementCarousel.locator("[data-achievements-image]").getAttribute("src"))?.includes("student-goal-5"),
        "achievements carousel: pagination dots do not select the corresponding photo");
    const arrows = await achievementCarousel.evaluate(root => {
        const image = root.querySelector(".achievements-slide img").getBoundingClientRect();
        const previous = root.querySelector("[data-achievements-prev]").getBoundingClientRect();
        const next = root.querySelector("[data-achievements-next]").getBoundingClientRect();
        return {
            previousSide: previous.right <= image.left + 18,
            nextSide: next.left >= image.right - 18,
            previousCenterY: Math.abs((previous.top + previous.height / 2) - (image.top + image.height / 2)),
            nextCenterY: Math.abs((next.top + next.height / 2) - (image.top + image.height / 2)),
        };
    });
    await check(arrows.previousSide && arrows.nextSide && arrows.previousCenterY < 40 && arrows.nextCenterY < 40,
        "achievements carousel: navigation controls must flank and vertically center beside the photo: " + JSON.stringify(arrows));
    await achievementCarousel.locator("[data-achievements-image]").click();
    const lightbox = page.getByRole("dialog", { name: "Фотография достижения" });
    await lightbox.waitFor({ state: "visible" });
    await check(await lightbox.locator("img").evaluate(img => getComputedStyle(img).objectFit) === "contain",
        "achievements carousel: full-size photo viewer must preserve the whole image");
    await page.keyboard.press("Escape");
    await lightbox.waitFor({ state: "detached" });
    const fifthSlide = await achievementCarousel.locator("[data-achievements-image]").getAttribute("src");
    await achievementCarousel.locator("[data-achievements-prev]").click();
    await page.waitForFunction(previous => document.querySelector("[data-achievements-image]")?.getAttribute("src") !== previous, fifthSlide);
    await check((await achievementCarousel.locator("[data-achievements-image]").getAttribute("src"))?.includes("student-goal-4"),
        "achievements carousel: previous arrow did not move backwards");
    await check(pageErrors.length === 0,
        "requested editorial corrections: browser errors: " + pageErrors.join(" | "));
    await context.close();
    return { label: "requested-editorial-corrections", status: "passed", grid, hero, software, achievement };
}

try {
    const results = [];
    results.push(await testRuntimeOriginInventory());
    results.push(await testRequestedEditorialCorrections());
    results.push(await testPartnerMapInteractions({ width: 1440, height: 1000 }, "desktop"));
    results.push(await testPartnerMapInteractions({ width: 390, height: 844 }, "mobile"));
    results.push(await testAdminBrandingAndStyles());
    results.push(await testCalendarInteractions());
    results.push(await testAchievementsEditorial());
    results.push(await testMobileNavigation());
    results.push(await testSiteMotionSystem());
    results.push(await testHomepageCarousel());
    results.push(await testHomepageResponsiveBreakpoints());
    results.push(await testHomepageImagePreview());
    results.push(await testPlanResponsiveLayout());
    results.push(await testAdmissionAndEventDetail());
    results.push(await testPlanCourseModal());
    results.push(await testPlanSkillsRendering());
    results.push(await testProfessorModal({ width: 1440, height: 1000 }, "desktop"));
    results.push(await testProfessorModal({ width: 390, height: 844 }, "mobile"));
    results.push(await testProfessorModal({ width: 320, height: 720 }, "compact-mobile"));
    results.push(await testPinnedAssets());
    results.push(await testNewsModal({ width: 1440, height: 1000 }, "desktop"));
    results.push(await testGraduateModal({ width: 1440, height: 1000 }, "desktop"));
    results.push(await testNewsModal({ width: 390, height: 844 }, "mobile"));
    results.push(await testGraduateModal({ width: 390, height: 844 }, "mobile"));
    results.push(await testGraduatesEditorialResponsive());
    results.push(await testContactResponsive());
    if (failures.length) throw new Error(failures.join("\n"));
    console.log(JSON.stringify({ status: "passed", results }, null, 2));
} catch (error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    await browserInstance.close();
}
