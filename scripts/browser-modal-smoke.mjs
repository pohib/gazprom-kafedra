const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
import { mkdir, writeFile } from "node:fs/promises";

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


const pinnedAssetUrls = [
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css",
    "https://cdnjs.cloudflare.com/ajax/libs/animate.css/4.1.1/animate.min.css",
    "https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css",
    "https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/cdn.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/wow/1.1.2/wow.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/jquery/3.6.0/jquery.min.js",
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
        () => Boolean(window.Alpine) && typeof window.WOW === "function",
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
    await page.waitForFunction(() => typeof window.jQuery === "function", null, { timeout: 10000 });
    for (const url of pinnedAssetUrls) {
        await check(statuses.get(url) === 200, "Pinned asset did not return HTTP 200: " + url);
    }
    await check(failures.length === 0, "Pinned assets failed to load: " + failures.join(", "));
    await check(integrityErrors.length === 0, "Browser reported SRI errors: " + integrityErrors.join(" | "));
    await context.close();
    return { label: "pinned-assets-and-csp-report-only", status: "passed", assets: pinnedAssetUrls.length, reportCollector: 204 };
}

async function testPlanCourseModal() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/plan/", { waitUntil: "domcontentloaded" });
    const trigger = page.locator(".course-item").first();
    const modal = page.getByRole("dialog", { name: /Философские проблемы в науке и технике/ });
    const closeButton = page.getByRole("button", { name: "Закрыть окно курса" });
    await check(await trigger.getAttribute("tabindex") === "0", "Plan modal trigger is not keyboard focusable");
    await trigger.focus();
    await page.keyboard.press("Enter");
    await modal.waitFor({ state: "visible" });
    await check(await modal.getAttribute("aria-hidden") === "false", "Plan modal did not expose its open state");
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
    await check(await trigger.evaluate(element => document.activeElement === element), "Plan modal did not restore focus to the course trigger after Escape");
    await check(!(await page.locator("body").evaluate(element => element.classList.contains("modal-open"))), "Plan modal left body scrolling locked after close");
    await trigger.click();
    await closeButton.click();
    await modal.waitFor({ state: "hidden" });
    await check(await trigger.evaluate(element => document.activeElement === element), "Plan modal close button did not restore focus");
    await check(pageErrors.length === 0, "Plan modal browser errors: " + pageErrors.join(" | "));
    await context.close();
    return { label: "plan-course-modal", status: "passed" };
}

async function testPlanSkillsRendering() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/plan/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
        const firstSkill = document.querySelector("#plan-page .professor-section ul li");
        return firstSkill && firstSkill.children.length === 2;
    }, null, { timeout: 10000 });
    const result = await page.locator("#plan-page .professor-section ul li").first().evaluate(element => ({
        childTags: Array.from(element.children, child => child.tagName),
        label: element.querySelector("strong")?.textContent.trim(),
        description: element.querySelector("span")?.textContent.trim(),
        hasHtmlDirective: Boolean(element.closest("[x-html]")),
    }));
    await check(result.childTags.join(",") === "STRONG,SPAN", "Plan skills: expected safe strong/span text structure");
    await check(["Знать:", "Уметь:", "Владеть:"].includes(result.label), "Plan skills: label was not rendered as text");
    await check(Boolean(result.description), "Plan skills: description is empty");
    await check(!result.hasHtmlDirective, "Plan skills: x-html remains on rendered content");
    await check(await page.locator("#plan-page [x-html]").count() === 0, "Plan page still contains x-html directives");
    await check(pageErrors.length === 0, "Plan skills: browser errors: " + pageErrors.join(" | "));
    await page.screenshot({ path: outputDir + "/plan-skills.png", fullPage: false });
    await context.close();
    return { label: "plan-skills-safe-rendering", status: "passed", result };
}

async function testNewsModal(viewport, suffix) {
    const context = await browserInstance.newContext({ viewport });
    const page = await context.newPage();
    page.on("pageerror", error => failures.push(suffix + " news page error: " + error.message));
    await page.goto(baseURL + "/events/", { waitUntil: "networkidle" });
    const trigger = page.locator(".news-card").first();
    const modal = page.getByRole("dialog", { name: /.+/ });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await modal.waitFor({ state: "visible" });
    const closeButton = page.locator(".news-modal-close");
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
        return { width: style.scrollbarWidth, color: style.scrollbarColor };
    });
    await check(scrollbar.width === "thin", suffix + " news: scrollbar is not styled thin");
    await page.screenshot({ path: outputDir + "/news-" + suffix + ".png", fullPage: false });
    const galleryTrigger = page.locator(".news-modal-gallery-item").first();
    await galleryTrigger.click();
    const fullImageModal = page.locator("#modal-image-full");
    await fullImageModal.waitFor({ state: "visible" });
    const fullImageClose = page.locator(".news-full-image-close");
    await check(await fullImageClose.evaluate(element => document.activeElement === element),
        suffix + " news image viewer: focus was not moved to its close button");
    await page.keyboard.press("Tab");
    await check(await page.locator(".news-full-image-prev")
        .evaluate(element => document.activeElement === element),
        suffix + " news image viewer: focus did not wrap inside the viewer");
    await page.keyboard.press("Escape");
    await fullImageModal.waitFor({ state: "hidden" });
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
    await filterButtons.first().click();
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



async function testPartnerMapInteractions(viewport, suffix) {
    const context = await browserInstance.newContext({ viewport });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    const response = await page.goto(baseURL + "/partners/", { waitUntil: "domcontentloaded" });
    await check(Boolean(response) && response.status() === 200, suffix + " partners: page did not load");
    await page.waitForFunction(() => typeof window.jQuery === "function", null, { timeout: 10000 });
    const markers = page.locator("#map-zoom-wrapper .map-marker");
    await check(await markers.count() === 8, suffix + " partners: expected eight map markers");
    const slider = page.locator("#map-zoom");
    await slider.evaluate(element => {
        element.value = "400";
        element.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(100);
    const zoomState = await page.locator("#map-zoom-wrapper").evaluate(element => ({
        transform: element.style.transform,
        scale: getComputedStyle(element).getPropertyValue("--marker-scale").trim(),
    }));
    await check(zoomState.transform.includes("scale(4)"), suffix + " partners: zoom slider did not scale the map");
    await check(Boolean(zoomState.scale), suffix + " partners: marker scale was not updated");
    const firstMarker = markers.first();
    await firstMarker.hover();
    const popover = firstMarker.locator(".map-popover");
    await page.waitForFunction(element => {
        const style = getComputedStyle(element);
        return style.visibility === "visible" && Number(style.opacity) > 0.9;
    }, await popover.elementHandle(), { timeout: 5000 });
    const beforeDrag = await page.locator("#map-zoom-wrapper").evaluate(element => element.style.transform);
    const bounds = await page.locator(".map-container").boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 35, bounds.y + bounds.height / 2 + 20, { steps: 4 });
    await page.mouse.up();
    const afterDrag = await page.locator("#map-zoom-wrapper").evaluate(element => element.style.transform);
    await check(beforeDrag !== afterDrag, suffix + " partners: map drag did not update its transform");
    await page.screenshot({ path: outputDir + "/partners-" + suffix + ".png", fullPage: false });
    await check(pageErrors.length === 0, suffix + " partners: browser errors: " + pageErrors.join(" | "));
    const markerCount = await markers.count();
    await context.close();
    return { label: "partners-map-" + suffix, status: "passed", markers: markerCount, zoom: zoomState.transform };
}

async function testAdminBrandingAndStyles() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/admin/login/", { waitUntil: "domcontentloaded" });
    await page.locator("#id_username").fill("browser-smoke-admin");
    await page.locator("#id_password").fill("ci-browser-smoke-password");
    await page.locator('input[type="submit"]').click();
    await page.waitForURL(url => url.pathname.endsWith("/admin/"));
    const branding = page.locator(".admin-branding");
    await branding.waitFor({ state: "visible" });
    await check(await page.locator(".admin-stat").count() === 3, "admin: expected all three visit statistic cards");
    await page.locator('link[href*="/static/css/admin"]').waitFor({ state: "attached" });
    await page.waitForFunction(
        () => Array.from(document.styleSheets).some(
            sheet => sheet.href && /^\/static\/css\/admin\.[^/]+\.css$/.test(new URL(sheet.href).pathname),
        ),
        null,
        { timeout: 10000 },
    );
    const computed = await page.evaluate(() => ({
        brandingDisplay: getComputedStyle(document.querySelector(".admin-branding")).display,
        statsDisplay: getComputedStyle(document.querySelector(".admin-stats")).display,
        statsGap: getComputedStyle(document.querySelector(".admin-stats")).gap,
        stylesheet: Array.from(document.styleSheets).some(
            sheet => sheet.href && /^\/static\/css\/admin\.[^/]+\.css$/.test(new URL(sheet.href).pathname),
        ),
    }));
    await check(computed.brandingDisplay === "flex", "admin: custom branding stylesheet was not applied");
    await check(computed.statsDisplay === "flex", "admin: statistics layout stylesheet was not applied");
    await check(computed.stylesheet, "admin: admin.css was not loaded");
    await page.screenshot({ path: outputDir + "/admin-index.png", fullPage: false });
    const graduateLink = page.locator('a[href*="/halloffame/graduate/"]').first();
    await check(await graduateLink.count() === 1, "admin: Graduate model link is missing");
    await graduateLink.click();
    await page.waitForURL(url => url.pathname.includes("/halloffame/graduate/"));
    await check(await page.locator("body").count() === 1, "admin: graduate changelist did not render");
    await page.screenshot({ path: outputDir + "/admin-graduates.png", fullPage: false });
    await check(pageErrors.length === 0, "admin: browser errors: " + pageErrors.join(" | "));
    await context.close();
    return { label: "admin-branding-and-graduate-changelist", status: "passed", computed };
}

async function testCalendarInteractions() {
    const context = await browserInstance.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    await page.goto(baseURL + "/events/calendar/", { waitUntil: "domcontentloaded" });
    const month = page.locator('[data-calendar-action="select-month"]').first();
    const monthValue = await month.getAttribute("data-month");
    await month.click();
    await page.waitForURL(url => url.pathname.includes("/month/" + monthValue + "/"));
    await page.locator('[data-calendar-action="select-day"]').first().click();
    await page.waitForURL(url => /\/day\/\d+\//.test(url.pathname));
    await page.locator('[data-calendar-action="reset"]').click();
    await page.waitForURL(url => url.pathname === "/events/calendar/");
    await context.close();
    return { label: "calendar-controls", status: "passed" };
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
    await menu.getByRole("link", { name: "Учебный план" }).click();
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

async function testHomepageCarousel() {
    const context = await browserInstance.newContext({
        viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
    const slider = page.locator(".homepage-carousel-track");
    await page.waitForFunction(() => {
        const track = document.querySelector(".homepage-carousel-track");
        return track && track.querySelectorAll("[data-carousel-slide]").length === 7;
    });
    const dots = page.locator('[aria-label="Choose slide"] .carousel-dot');
    await check(await dots.count() === 7, "homepage carousel: expected seven slide indicators");
    const carouselRegion = page.getByRole("region", { name: "Фотогалерея кафедры" });
    await check(await carouselRegion.getAttribute("aria-roledescription") === "carousel",
        "homepage carousel: accessible carousel role description is missing");
    await check(await carouselRegion.locator('[data-carousel-slide][role="group"]').count() === 7,
        "homepage carousel: slides are not exposed as accessible groups");
    await check(await carouselRegion.locator('[data-carousel-slide]').first().getAttribute("aria-label") === "Слайд 1 из 7",
        "homepage carousel: slide position is not announced to assistive technology");
    const activeDot = () => page.locator('[aria-label="Choose slide"] .carousel-dot-active');
    await check(await activeDot().getAttribute("aria-label") === "Go to slide 1",
        "homepage carousel: first slide should be active initially");

    await page.getByRole("button", { name: "Next slide" }).click();
    await check(await activeDot().getAttribute("aria-label") === "Go to slide 2",
        "homepage carousel: next button did not advance");
    await dots.nth(4).click();
    await check(await activeDot().getAttribute("aria-label") === "Go to slide 5",
        "homepage carousel: indicator did not navigate to requested slide");
    await page.getByRole("button", { name: "Previous slide" }).click();
    await check(await activeDot().getAttribute("aria-label") === "Go to slide 4",
        "homepage carousel: previous button did not move backwards");

    const slideImages = await slider.locator("img").evaluateAll(images =>
        images.map(image => ({ alt: image.alt, complete: image.complete })),
    );
    await check(slideImages.every(image => image.alt && image.complete),
        "homepage carousel: slide images must load and have descriptive alt text");

    const carousel = page.locator("#targetSection [x-data^='homepageCarousel']");
    await page.waitForFunction(() => {
        const root = document.querySelector("#targetSection [x-data^='homepageCarousel']");
        return root && window.Alpine && window.Alpine.$data(root)?.intervalId !== undefined;
    });
    const timerState = () => carousel.evaluate(element => {
        const state = window.Alpine.$data(element);
        return { intervalId: state.intervalId, reasons: Array.from(state.pauseReasons) };
    });
    // Clear focus and pointer hover left by the preceding navigation checks.
    await page.locator('button[aria-label="Previous slide"]').evaluate(element => element.blur());
    await page.mouse.move(5, 5);
    const rotationButton = page.locator(".homepage-carousel-rotation");
    await check(await rotationButton.getAttribute("aria-label") === "Остановить автопрокрутку",
        "homepage carousel: rotation control has an incorrect initial accessible name");
    await check(await rotationButton.isVisible(),
        "homepage carousel: accessible rotation control is missing");
    await check(await carouselRegion.getAttribute("aria-live") === "off",
        "homepage carousel: live region should be off while autoplay is active");
    await rotationButton.click();
    let rotationState = await timerState();
    await check(rotationState.intervalId === null && rotationState.reasons.includes("manual"),
        "homepage carousel: rotation control did not pause autoplay");
    await check(await page.getByRole("button", { name: "Включить автопрокрутку" }).getAttribute("aria-pressed") === "true",
        "homepage carousel: paused state is not exposed to assistive technology");
    await check(await carouselRegion.getAttribute("aria-live") === "polite",
        "homepage carousel: live region should announce manually controlled slides while paused");
    await rotationButton.evaluate(element => element.blur());
    await page.mouse.move(5, 5);
    await page.getByRole("button", { name: "Включить автопрокрутку" }).click();
    rotationState = await timerState();
    await check(!rotationState.reasons.includes("manual"),
        "homepage carousel: rotation control did not clear the manual pause");
    await rotationButton.evaluate(element => element.blur());
    await page.mouse.move(5, 5);
    rotationState = await timerState();
    await check(rotationState.intervalId !== null && rotationState.reasons.length === 0,
        "homepage carousel: autoplay did not resume after explicit restart");
    await check(await carouselRegion.getAttribute("aria-live") === "off",
        "homepage carousel: live region did not return to off during autoplay");
    await carousel.dispatchEvent("mouseenter");
    await carousel.dispatchEvent("focusin", { relatedTarget: null });
    let pauseState = await timerState();
    await check(pauseState.intervalId === null
        && pauseState.reasons.includes("hover") && pauseState.reasons.includes("focus"),
    "homepage carousel: hover and focus should independently pause autoplay");
    await carousel.dispatchEvent("mouseleave");
    pauseState = await timerState();
    await check(pauseState.intervalId === null && pauseState.reasons.includes("focus"),
        "homepage carousel: leaving hover resumed autoplay while focus remained inside");
    await carousel.evaluate(element => element.dispatchEvent(new FocusEvent("focusout", {
        bubbles: true,
        relatedTarget: document.body,
    })));
    pauseState = await timerState();
    await check(pauseState.intervalId !== null && pauseState.reasons.length === 0,
        "homepage carousel: autoplay did not resume after all pause reasons cleared");
    await carousel.dispatchEvent("mouseenter");
    await carousel.dispatchEvent("focusin", { relatedTarget: null });
    await carousel.dispatchEvent("mouseleave");
    await carousel.evaluate(element => element.dispatchEvent(new FocusEvent("focusout", {
        bubbles: true,
        relatedTarget: document.body,
    })));
    await check((await timerState()).intervalId !== null,
        "homepage carousel: overlapping hover/focus pause cycle left autoplay stopped");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => {
        const root = document.querySelector("#targetSection [x-data^='homepageCarousel']");
        const state = root && window.Alpine && window.Alpine.$data(root);
        return state && state.intervalId === null && state.pauseReasons.has("reduced-motion");
    });
    pauseState = await timerState();
    await check(pauseState.intervalId === null && pauseState.reasons.includes("reduced-motion"),
        "homepage carousel: reduced-motion preference did not stop autoplay");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction(() => {
        const root = document.querySelector("#targetSection [x-data^='homepageCarousel']");
        const state = root && window.Alpine && window.Alpine.$data(root);
        return state && state.intervalId !== null && !state.pauseReasons.has("reduced-motion");
    });
    pauseState = await timerState();
    await check(pauseState.intervalId !== null && !pauseState.reasons.includes("reduced-motion"),
        "homepage carousel: autoplay did not resume after reduced-motion preference cleared");

    await check(pageErrors.length === 0,
        "homepage carousel: browser errors: " + pageErrors.join(" | "));
    await page.screenshot({ path: outputDir + "/homepage-carousel-desktop.png", fullPage: false });
    await context.close();

    const mobileContext = await browserInstance.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileContext.newPage();
    await mobilePage.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
    await mobilePage.waitForFunction(() =>
        document.querySelectorAll(".homepage-carousel-track [data-carousel-slide]").length === 7,
    );
    const mobileTrack = mobilePage.locator(".homepage-carousel-track");
    // WOW.js keeps off-screen sections hidden until their reveal animation starts.
    // Scroll the carousel into view before checking that its controls are interactive.
    await mobileTrack.scrollIntoViewIfNeeded();
    await mobilePage.waitForFunction(() => {
        const section = document.querySelector("#targetSection");
        return section && getComputedStyle(section).visibility === "visible";
    });
    const mobileMetrics = await mobileTrack.evaluate(element => {
        const viewportWidth = document.documentElement.clientWidth;
        const overflowingElements = Array.from(document.querySelectorAll("body *"))
            .filter(node => !node.closest(".homepage-carousel-track"))
            .map(node => {
                const rect = node.getBoundingClientRect();
                const style = getComputedStyle(node);
                const ancestors = [];
                for (let parent = node.parentElement; parent && ancestors.length < 5; parent = parent.parentElement) {
                    const parentRect = parent.getBoundingClientRect();
                    ancestors.push({
                        tag: parent.tagName.toLowerCase(),
                        id: parent.id || null,
                        className: typeof parent.className === "string" ? parent.className.slice(0, 100) : null,
                        left: Math.round(parentRect.left * 10) / 10,
                        right: Math.round(parentRect.right * 10) / 10,
                        overflowX: getComputedStyle(parent).overflowX,
                    });
                }
                return {
                    tag: node.tagName.toLowerCase(),
                    id: node.id || null,
                    className: typeof node.className === "string" ? node.className.slice(0, 120) : null,
                    left: Math.round(rect.left * 10) / 10,
                    right: Math.round(rect.right * 10) / 10,
                    width: Math.round(rect.width * 10) / 10,
                    scrollWidth: node.scrollWidth,
                    clientWidth: node.clientWidth,
                    overflowX: style.overflowX,
                    position: style.position,
                    ancestors,
                };
            })
            .filter(item => item.width > 0 && (item.left < -1 || item.right > viewportWidth + 1))
            .sort((a, b) => b.right - a.right)
            .slice(0, 30);
        return {
            width: element.clientWidth,
            scrollWidth: element.scrollWidth,
            height: element.clientHeight,
            slideCount: element.querySelectorAll("[data-carousel-slide]").length,
            viewportWidth,
            documentScrollWidth: document.documentElement.scrollWidth,
            bodyScrollWidth: document.body.scrollWidth,
            pageOverflow: document.documentElement.scrollWidth > viewportWidth,
            overflowingElements,
        };
    });
    await check(mobileMetrics.width > 0 && mobileMetrics.height > 0
        && mobileMetrics.scrollWidth >= mobileMetrics.width * 6,
    "homepage carousel: mobile track dimensions or horizontal slides are incorrect");
    await check(mobileMetrics.slideCount === 7,
        "homepage carousel: mobile layout does not contain all seven slides");
    await check(!mobileMetrics.pageOverflow,
        "homepage: document has horizontal overflow: " + JSON.stringify(mobileMetrics));
    const mobileDots = mobilePage.locator('[aria-label="Choose slide"] .carousel-dot');
    await check(await mobileDots.count() === 7,
        "homepage carousel: mobile layout should expose seven slide indicators");
    const mobileNextButton = mobilePage.locator('button[aria-label="Next slide"]');
    const mobileNextDiagnostics = await mobileNextButton.evaluateAll(buttons => buttons.map(button => {
        const rect = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        const hiddenAncestors = [];
        for (let parent = button; parent; parent = parent.parentElement) {
            if (parent.getAttribute("aria-hidden") === "true" || parent.inert) {
                hiddenAncestors.push({
                    tag: parent.tagName.toLowerCase(),
                    id: parent.id || null,
                    className: typeof parent.className === "string" ? parent.className : null,
                    ariaHidden: parent.getAttribute("aria-hidden"),
                    inert: parent.inert,
                });
            }
        }
        return {
            outerHTML: button.outerHTML,
            display: style.display,
            visibility: style.visibility,
            opacity: style.opacity,
            width: rect.width,
            height: rect.height,
            hiddenAncestors,
        };
    }));
    await check(await mobileNextButton.count() === 1,
        "homepage carousel: mobile next control is missing from DOM: " + JSON.stringify(mobileNextDiagnostics));
    await check(await mobileNextButton.isVisible(),
        "homepage carousel: mobile next control is not visible: " + JSON.stringify(mobileNextDiagnostics));
    await mobileNextButton.click();
    await check(await mobilePage.locator(".carousel-dot-active").getAttribute("aria-label") === "Go to slide 2",
        "homepage carousel: mobile next control did not advance");
    await mobileDots.nth(0).click();
    await check(await mobilePage.locator(".carousel-dot-active").getAttribute("aria-label") === "Go to slide 1",
        "homepage carousel: mobile indicator did not navigate");
    await mobileTrack.scrollIntoViewIfNeeded();
    await mobilePage.waitForTimeout(150);
    await mobileTrack.screenshot({ path: outputDir + "/homepage-carousel-mobile.png" });
    await mobileContext.close();
    return { label: "homepage-carousel", status: "passed", slides: 7, mobileMetrics };
}

async function testHomepageResponsiveBreakpoints() {
    const widths = [320, 390, 640, 768, 1024, 1440];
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
            Boolean(document.querySelector(".hero-wrapper"))
            && Boolean(document.querySelector("#places-block"))
            && Boolean(document.querySelector("#location-block")),
        );

        const metrics = await page.evaluate(() => {
            const viewportWidth = document.documentElement.clientWidth;
            const selectors = [
                ".hero-wrapper",
                "#targetSection",
                ".task-container",
                ".mobile-gallery",
                "#places-block",
                "#location-block",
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

        await check(!metrics.pageOverflow,
            "homepage responsive layout: horizontal overflow at " + width + "px: " + JSON.stringify(metrics));
        await check(metrics.sections.every(section => section.width > 0
            && section.left >= -1 && section.right <= metrics.viewportWidth + 1),
        "homepage responsive layout: a primary section exceeds the viewport at "
            + width + "px: " + JSON.stringify(metrics));
        await check(pageErrors.length === 0,
            "homepage responsive layout: browser errors at " + width + "px: " + pageErrors.join(" | "));
        if (width === 390) {
            await page.evaluate(() => {
                document.querySelectorAll(".wow").forEach(element => {
                    element.classList.remove("wow");
                    element.style.removeProperty("visibility");
                });
            });
            await page.screenshot({
                path: outputDir + "/homepage-full-mobile.png",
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
        // WOW.js intentionally keeps off-screen content hidden until its animation starts.
        // Disable only that presentation layer in this interaction test.
        await page.evaluate(() => {
            // WOW.js may hide either the gallery itself or an ancestor section.
            document.querySelectorAll(".wow").forEach(element => {
                element.classList.remove("wow");
                element.style.removeProperty("visibility");
            });
            document.querySelectorAll(".mobile-gallery, .mobile-gallery *").forEach(element => {
                element.style.removeProperty("visibility");
            });
        });

        const previewTrigger = page.locator(".mobile-gallery [data-preview-image]").first();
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

try {
    const results = [];
    results.push(await testRuntimeOriginInventory());
    results.push(await testPartnerMapInteractions({ width: 1440, height: 1000 }, "desktop"));
    results.push(await testPartnerMapInteractions({ width: 390, height: 844 }, "mobile"));
    results.push(await testAdminBrandingAndStyles());
    results.push(await testCalendarInteractions());
    results.push(await testMobileNavigation());
    results.push(await testHomepageCarousel());
    results.push(await testHomepageResponsiveBreakpoints());
    results.push(await testHomepageImagePreview());
    results.push(await testPlanCourseModal());
    results.push(await testPlanSkillsRendering());
    results.push(await testPinnedAssets());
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
