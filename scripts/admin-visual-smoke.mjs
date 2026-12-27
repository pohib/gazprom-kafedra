const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
import { mkdir, writeFile } from "node:fs/promises";

const baseURL = process.env.SMOKE_BASE_URL || "http://127.0.0.1:8080";
const username = process.env.ADMIN_VISUAL_SMOKE_USERNAME;
const password = process.env.ADMIN_VISUAL_SMOKE_PASSWORD;
if (!username || !password) throw new Error("Admin visual smoke credentials are required.");
const outputDir = "artifacts/admin-visual-smoke";
await mkdir(outputDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const failures = [];
const results = [];

async function check(condition, message) {
    if (!condition) throw new Error(message);
}

try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.on("pageerror", error => failures.push(error.stack || error.message));
    page.on("console", message => {
        if (message.type() === "error") failures.push("console: " + message.text() + " @ " + JSON.stringify(message.location()));
    });
    const loginResponse = await page.goto(baseURL + "/admin/", { waitUntil: "domcontentloaded" });
    await check(loginResponse && loginResponse.status() < 400, "Admin login page did not load.");
    await check(await page.locator(".admin-login-card").count() === 1, "Custom login layout is missing.");
    const loginHeaderDisplay = await page.locator("#header").evaluate(element => getComputedStyle(element).display);
    await check(loginHeaderDisplay === "none", "Custom admin header must be hidden on the login page.");
    await check(await page.locator(".admin-login-card h1").textContent() === "Панель входа", "Minimal login panel heading is missing.");
    await check(await page.locator(".admin-login-aside, .admin-login-security, .admin-login-back").count() === 0, "Unnecessary login content is still visible.");
    await check(await page.locator("#login-form .admin-login-field").count() === 2, "Login panel must contain only username and password fields.");
    await check(await page.locator(".admin-login-submit").textContent() === "Войти", "Login button must not contain decorative arrows.");
    await check((loginResponse.headers()["x-robots-tag"] || "").includes("noindex"), "Admin login must not be indexed.");
    await check((loginResponse.headers()["cache-control"] || "").includes("no-store"), "Admin login response must not be cached.");
    await check((loginResponse.headers()["referrer-policy"] || "") === "strict-origin-when-cross-origin", "Admin login must use the strict cross-origin referrer policy.");
    await check(await page.locator("#id_username").getAttribute("autocomplete") === "username", "Username autocomplete hint is missing.");
    await check(await page.locator("#id_password").getAttribute("autocomplete") === "current-password", "Password autocomplete hint is missing.");
    await page.screenshot({ path: outputDir + "/login-desktop.png", fullPage: true });
    for (const viewport of [
        { width: 1920, height: 1080 },
        { width: 1440, height: 1000 },
        { width: 1024, height: 900 },
        { width: 800, height: 900 },
        { width: 430, height: 932 },
        { width: 390, height: 844 },
        { width: 320, height: 720 },
    ]) {
        await page.setViewportSize(viewport);
        const metrics = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth,
            document: document.documentElement.scrollWidth,
            body: document.body.scrollWidth,
            card: (() => {
                const rect = document.querySelector(".admin-login-card").getBoundingClientRect();
                return { left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
            })(),
        }));
        await check(metrics.document <= metrics.viewport + 1, "Login page horizontal overflow at " + viewport.width + "px: " + JSON.stringify(metrics));
        await check(metrics.body <= metrics.viewport + 1, "Login page body overflow at " + viewport.width + "px: " + JSON.stringify(metrics));
        await check(metrics.card.left >= -1 && metrics.card.right <= metrics.viewport + 1, "Login card exceeds viewport at " + viewport.width + "px: " + JSON.stringify(metrics));
        if (viewport.width === 390 || viewport.width === 320) {
            await page.screenshot({ path: outputDir + "/login-" + viewport.width + ".png", fullPage: true });
        }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await check(await page.locator('link[href*="/static/css/admin."]').count() === 1, "Custom admin stylesheet is missing.");
    const stylesheetPath = await page.locator('link[href*="/static/css/admin."]').getAttribute("href");
    const stylesheetResponse = await page.request.get(new URL(stylesheetPath, baseURL).toString());
    await check(stylesheetResponse.status() === 200, "Admin stylesheet returned HTTP " + stylesheetResponse.status());
    const stylesheetText = await stylesheetResponse.text();
    await check(stylesheetText.includes(".admin-login-card") && stylesheetText.includes(".admin-sidebar"), "Admin stylesheet is incomplete.");
    const loginContext = await page.evaluate(() => {
        const form = document.querySelector("#login-form");
        return {
            origin: window.location.origin,
            href: window.location.href,
            action: form.action,
            actionOrigin: new URL(form.action).origin,
        };
    });
    console.log("ADMIN_LOGIN_CONTEXT=" + JSON.stringify(loginContext));
    await check(loginContext.origin === new URL(baseURL).origin, "Admin login page has an unexpected origin: " + JSON.stringify(loginContext));
    await check(loginContext.actionOrigin === loginContext.origin, "Admin login form posts cross-origin: " + JSON.stringify(loginContext));
    page.on("request", request => {
        if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/login/")) {
            console.log("ADMIN_LOGIN_POST_ORIGIN=" + (request.headers().origin || "missing"));
        }
    });
    await page.locator("#id_username").fill(username);
    await page.locator("#id_password").fill(password);
    await page.locator("#login-form button[type=submit]").click();
    await page.waitForURL(url => !url.pathname.endsWith("/login/"), { timeout: 10000 });
    await check(await page.locator(".admin-dashboard").count() === 1, "Custom dashboard did not render after login.");
    await check(await page.locator(".admin-sidebar").count() === 1, "Custom sidebar did not render.");
    const dashboardSurface = await page.evaluate(() => {
        const content = document.querySelector("#content");
        const breadcrumb = document.querySelector(".admin-breadcrumbs");
        const contentStyle = getComputedStyle(content);
        const parent = content.parentElement;
        return {
            viewport: document.documentElement.clientWidth,
            contentWidth: content.getBoundingClientRect().width,
            contentLeft: content.getBoundingClientRect().left,
            contentRight: content.getBoundingClientRect().right,
            contentPaddingLeft: Number.parseFloat(contentStyle.paddingLeft),
            contentFloat: contentStyle.float,
            parentWidth: parent.getBoundingClientRect().width,
            containerWidth: document.querySelector("#container").getBoundingClientRect().width,
            breadcrumbTextLeft: breadcrumb?.querySelector("a")?.getBoundingClientRect().left ?? -1,
            breadcrumbPaddingLeft: breadcrumb ? Number.parseFloat(getComputedStyle(breadcrumb).paddingLeft) : -1,
            breadcrumbBackground: breadcrumb ? getComputedStyle(breadcrumb).backgroundColor : "missing",
        };
    });
    await check(dashboardSurface.containerWidth >= dashboardSurface.viewport - 1
        && dashboardSurface.contentWidth >= dashboardSurface.viewport - 350
        && dashboardSurface.contentRight >= dashboardSurface.viewport - 40
        && dashboardSurface.contentRight <= dashboardSurface.viewport - 20,
        "Admin dashboard does not use the available desktop width: " + JSON.stringify(dashboardSurface));
    await check(dashboardSurface.breadcrumbBackground === "rgba(0, 0, 0, 0)"
        && Math.abs(dashboardSurface.breadcrumbTextLeft - dashboardSurface.contentLeft - dashboardSurface.contentPaddingLeft) <= 3,
        "Admin breadcrumb bar must be transparent and aligned with the content column: " + JSON.stringify(dashboardSurface));
    await check(await page.locator(".admin-brand-copy strong").textContent() === "Панель управления", "Neutral admin branding is missing.");
    await check(await page.locator("#header").innerText().then(value => !value.includes("Газпром ВНИИГАЗ")), "Organization-specific branding remains in admin header.");
    await check(await page.locator(".admin-user-label").textContent() === "Учётная запись", "Account identity label is missing.");
    await check(await page.locator("body").innerText().then(value => !/[←→↗↘↑↓⇢➜➝⌄«»]/u.test(value)), "Decorative arrows remain in the admin interface.");
    const visualLanguage = await page.evaluate(() => {
        const header = getComputedStyle(document.querySelector("#header"));
        const hero = getComputedStyle(document.querySelector(".admin-dashboard-intro"));
        const card = getComputedStyle(document.querySelector(".admin-app-card"));
        const sidebar = getComputedStyle(document.querySelector("#nav-sidebar"));
        return {
            headerBlur: header.backdropFilter || header.webkitBackdropFilter,
            headerBackground: header.backgroundImage,
            heroBackground: hero.backgroundImage,
            heroRadius: hero.borderRadius,
            heroShadow: hero.boxShadow,
            heroHeadingColor: getComputedStyle(document.querySelector(".admin-dashboard-title")).color,
            cardShadow: card.boxShadow,
            sidebarRadius: sidebar.borderRadius,
            sidebarShadow: sidebar.boxShadow,
        };
    });
    await check(visualLanguage.headerBlur !== "none" && visualLanguage.headerBlur !== "",
        "Admin header lost its glass blur treatment: " + JSON.stringify(visualLanguage));
    await check(visualLanguage.heroBackground.includes("gradient") && visualLanguage.heroRadius !== "0px"
        && visualLanguage.heroShadow !== "none" && visualLanguage.heroHeadingColor === "rgb(255, 255, 255)",
        "Editorial dashboard hero lost its layered visual treatment: " + JSON.stringify(visualLanguage));
    await check(visualLanguage.cardShadow !== "none" && visualLanguage.sidebarRadius !== "0px"
        && visualLanguage.sidebarShadow !== "none",
        "Admin cards or sidebar lost their depth and surface styling: " + JSON.stringify(visualLanguage));
    results.push({ label: "admin-visual-design-contract", status: "passed", visualLanguage });
    await page.screenshot({ path: outputDir + "/dashboard-desktop.png", fullPage: true });

    const viewports = [
        { width: 1920, height: 1080 },
        { width: 1440, height: 1000 },
        { width: 1024, height: 900 },
        { width: 800, height: 900 },
        { width: 430, height: 932 },
        { width: 390, height: 844 },
        { width: 320, height: 720 },
    ];
    for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(80);
        const metrics = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth,
            document: document.documentElement.scrollWidth,
            body: document.body.scrollWidth,
            sidebar: document.querySelector("#nav-sidebar")?.getBoundingClientRect().width || 0,
            content: document.querySelector("#content")?.getBoundingClientRect().width || 0,
            media800: window.matchMedia("(max-width: 800px)").matches,
            headerWrap: getComputedStyle(document.querySelector("#header")).flexWrap,
            userTools: (() => { const node = document.querySelector("#user-tools"); const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return { position: style.position, width: Math.round(rect.width), flex: style.flex, marginLeft: style.marginLeft }; })(),
            contentStyle: (() => { const node = document.querySelector("#content"); const style = getComputedStyle(node); return { marginLeft: style.marginLeft, width: style.width, className: node.className }; })(),
            overflowing: Array.from(document.querySelectorAll("body *")).map(element => {
                const rect = element.getBoundingClientRect();
                return { tag: element.tagName, id: element.id, className: typeof element.className === "string" ? element.className.slice(0, 100) : "", left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
            }).filter(item => item.width > 0 && (item.left < -1 || item.right > document.documentElement.clientWidth + 1)).slice(0, 16),
        }));
        await check(metrics.document <= metrics.viewport + 1, "Dashboard horizontal overflow at " + viewport.width + "px: " + JSON.stringify(metrics));
        await check(metrics.body <= metrics.viewport + 1, "Body horizontal overflow at " + viewport.width + "px: " + JSON.stringify(metrics));
        await check(metrics.sidebar > 0, "Custom sidebar is hidden at " + viewport.width + "px.");
        if (viewport.width > 800) {
            await check(metrics.content >= viewport.width - 350,
                "Admin desktop content column is unnecessarily narrow at " + viewport.width + "px: "
                    + JSON.stringify(metrics));
        }
        if (viewport.width === 390) {
            const toggle = page.locator("label[for='admin-sidebar-toggle']");
            const toggleInput = page.locator("#admin-sidebar-toggle");
            await check(await toggle.isVisible() && await toggleInput.isVisible(),
                "Mobile admin sidebar toggle is not visible or keyboard-focusable.");
            await check(await page.locator(".admin-sidebar-content").isHidden(), "Mobile admin sidebar should start collapsed.");
            await toggleInput.focus();
            await page.keyboard.press("Space");
            await check(await page.locator(".admin-sidebar-content").isVisible()
                && await page.locator(".admin-sidebar-group").count() >= 3,
                "Keyboard activation did not expand the mobile admin sidebar.");
            await page.keyboard.press("Space");
            await check(await page.locator(".admin-sidebar-content").isHidden(),
                "Keyboard activation did not collapse the mobile admin sidebar.");
        }
        results.push({ label: "dashboard-responsive", viewport, metrics });
        if (viewport.width === 390 || viewport.width === 320) {
            await page.screenshot({ path: outputDir + "/dashboard-" + viewport.width + ".png", fullPage: true });
        }
    }

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(baseURL + "/admin/news/news/", { waitUntil: "domcontentloaded" });
    await check(await page.locator("#changelist").count() === 1, "Native Django changelist was not preserved.");
    await check(await page.locator("#changelist-search input[name=q]").count() === 1, "Changelist search is missing.");
    await check(await page.locator("#changelist-filter").count() === 1, "Changelist filters are missing.");
    const changelistLayout = await page.evaluate(() => {
        const content = document.querySelector("#content");
        const contentMain = document.querySelector("#content-main");
        const contentStyle = getComputedStyle(content);
        const paddingLeft = Number.parseFloat(contentStyle.paddingLeft);
        const paddingRight = Number.parseFloat(contentStyle.paddingRight);
        return {
            viewport: document.documentElement.clientWidth,
            content: content.getBoundingClientRect().width,
            contentLeft: content.getBoundingClientRect().left,
            contentRight: content.getBoundingClientRect().right,
            contentInner: content.getBoundingClientRect().width - paddingLeft - paddingRight,
            contentMain: contentMain.getBoundingClientRect().width,
            contentStart: document.querySelector("#content-start")?.getBoundingClientRect().width ?? 0,
            changelist: document.querySelector("#changelist").getBoundingClientRect().width,
            results: document.querySelector("#changelist .results").getBoundingClientRect().width,
            filter: document.querySelector("#changelist-filter").getBoundingClientRect().width,
            logoutColor: getComputedStyle(document.querySelector("#logout-form button")).color,
            nativeSidebarToggle: getComputedStyle(document.querySelector("#toggle-nav-sidebar")).display,
            searchButton: (() => {
                const node = document.querySelector("#changelist-search input[type=submit], #changelist-search button");
                return node ? { disabled: node.disabled, color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor, tag: node.tagName, type: node.type } : null;
            })(),
            bulkActionButton: (() => {
                const node = document.querySelector("#changelist .actions input[type=submit], #changelist .actions button");
                return node ? { disabled: node.disabled, color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor } : null;
            })(),
            paddingLeft,
            paddingRight,
        };
    });
    await check(changelistLayout.content >= changelistLayout.viewport - 350
        && changelistLayout.contentRight >= changelistLayout.viewport - 40
        && changelistLayout.contentMain >= changelistLayout.contentInner - 8
        && changelistLayout.changelist >= changelistLayout.contentMain - 8
        && changelistLayout.filter >= 220 && changelistLayout.filter <= 260
        && changelistLayout.results >= changelistLayout.contentMain - 280
        && changelistLayout.nativeSidebarToggle === "none"
        && changelistLayout.logoutColor === "rgb(49, 83, 108)"
        && changelistLayout.searchButton?.color === "rgb(255, 255, 255)"
        && changelistLayout.searchButton?.background === "rgb(0, 121, 194)"
        && (changelistLayout.bulkActionButton?.disabled
            ? changelistLayout.bulkActionButton.color === "rgb(82, 109, 128)"
            : changelistLayout.bulkActionButton?.color === "rgb(255, 255, 255)"),
        "Admin changelist does not fill the desktop workspace: " + JSON.stringify(changelistLayout));
    results.push({ label: "changelist-desktop-layout", viewport: 1440, metrics: changelistLayout });
    await page.screenshot({ path: outputDir + "/news-changelist.png", fullPage: true });

    for (const viewport of [{ width: 800, height: 900 }, { width: 430, height: 932 }, { width: 390, height: 844 }, { width: 320, height: 720 }]) {
        await page.setViewportSize(viewport);
        const metrics = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth,
            document: document.documentElement.scrollWidth,
            body: document.body.scrollWidth,
            results: document.querySelector("#changelist .results")?.clientWidth || 0,
            resultsScroll: document.querySelector("#changelist .results")?.scrollWidth || 0,
            overflowing: Array.from(document.querySelectorAll("body *")).map(element => {
                const rect = element.getBoundingClientRect();
                return { tag: element.tagName, id: element.id, className: typeof element.className === "string" ? element.className.slice(0, 100) : "", left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
            }).filter(item => item.width > 0 && (item.left < -1 || item.right > document.documentElement.clientWidth + 1)).slice(0, 18),
        }));
        await check(metrics.document <= metrics.viewport + 1, "Changelist horizontal overflow at " + viewport.width + "px: " + JSON.stringify(metrics));
        await check(metrics.body <= metrics.viewport + 1, "Changelist body overflow at " + viewport.width + "px: " + JSON.stringify(metrics));
        results.push({ label: "changelist-responsive", viewport, metrics });
        if (viewport.width === 390 || viewport.width === 320) {
            await page.screenshot({ path: outputDir + "/changelist-" + viewport.width + ".png", fullPage: true });
        }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });

    const fuzzInputs = [
        "<script>alert(1)</script>",
        "</td><img src=x onerror=alert(1)>",
        "'; \" autofocus onfocus=\"alert(1)",
        "Кафедра Газпром — ТИУ",
        "漢字かなカナ 한글 العربية עברית",
        "A\u0301e\u0308 👩🏽‍💻 🛢️",
        "x".repeat(1800),
        "><svg><foreignObject><p>fuzz</p></foreignObject></svg>",
    ];
    for (const payload of fuzzInputs) {
        await page.locator("#changelist-search input[name=q]").fill(payload);
        await page.locator("#changelist-search input[name=q]").press("Enter");
        await page.waitForLoadState("domcontentloaded");
        await check(await page.locator("#changelist").count() === 1, "Changelist broke after fuzz query.");
        await check(await page.locator("body").evaluate(node => node.scrollWidth <= document.documentElement.clientWidth + 1), "Fuzz query caused horizontal overflow.");
    }
    await check(failures.length === 0, "Admin browser errors: " + failures.join(" | "));
    results.push({ label: "admin-fuzz-search-inputs", status: "passed", cases: fuzzInputs.length });

    await page.goto(baseURL + "/admin/news/news/add/", { waitUntil: "domcontentloaded" });
    await check(await page.locator("#content-main form").count() >= 1, "Native admin add form is missing.");
    await check(await page.locator(".submit-row input[type=submit]").count() >= 1, "Native save controls are missing.");
    const formSurface = await page.evaluate(() => {
        const form = document.querySelector("#content-main form");
        const rows = form.querySelectorAll(".form-row");
        const fields = form.querySelectorAll("input:not([type=hidden]), textarea, select");
        const fieldset = form.querySelector("fieldset.module");
        return {
            rows: rows.length,
            fields: fields.length,
            fieldsetRadius: fieldset ? getComputedStyle(fieldset).borderRadius : "",
            customEditor: Boolean(form.querySelector("[data-admin-editor]")),
            editorIntro: Boolean(form.querySelector("[data-admin-editor-intro]")),
            editorSections: form.querySelectorAll(".admin-editor-section").length,
            textareaWidth: Math.round(form.querySelector("textarea")?.getBoundingClientRect().width || 0),
            formWidth: Math.round(form.getBoundingClientRect().width),
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: document.documentElement.clientWidth,
        };
    });
    await check(formSurface.rows > 0 && formSurface.fields > 1, "Admin form field groups are incomplete: " + JSON.stringify(formSurface));
    await check(formSurface.customEditor && formSurface.editorIntro && formSurface.editorSections >= 3,
        "Purpose-built admin editor sections are missing: " + JSON.stringify(formSurface));
    await check(formSurface.fieldsetRadius === "12px", "Custom form surface styling is missing: " + JSON.stringify(formSurface));
    await check(formSurface.textareaWidth >= 500, "Long-form content editor is too narrow on desktop: " + JSON.stringify(formSurface));
    await check(formSurface.documentWidth <= formSurface.viewportWidth + 1, "Admin form overflows at desktop width: " + JSON.stringify(formSurface));
    const firstField = page.locator("#content-main form input:not([type=hidden]), #content-main form textarea, #content-main form select").first();
    await firstField.focus();
    const focusWidth = await firstField.evaluate(node => getComputedStyle(node).outlineWidth);
    await check(parseFloat(focusWidth) >= 3, "Admin form keyboard focus indicator is missing.");
    results.push({ label: "admin-form-surface-and-keyboard-focus", status: "passed", metrics: formSurface });
    await page.screenshot({ path: outputDir + "/news-add-form.png", fullPage: true });

    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 720 }]) {
        await page.setViewportSize(viewport);
        const metrics = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth,
            document: document.documentElement.scrollWidth,
            body: document.body.scrollWidth,
        }));
        await check(metrics.document <= metrics.viewport + 1, "Admin form horizontal overflow at " + viewport.width + "px: " + JSON.stringify(metrics));
        await check(metrics.body <= metrics.viewport + 1, "Admin form body overflow at " + viewport.width + "px: " + JSON.stringify(metrics));
        const submitPosition = await page.locator(".submit-row").evaluate(node => getComputedStyle(node).position);
        await check(await page.locator("[data-admin-editor]").count() === 1,
            "Custom content editor disappeared at " + viewport.width + "px.");
        await check(submitPosition === "static",
            "Mobile admin save controls must not cover form fields at " + viewport.width + "px: " + submitPosition);
        results.push({ label: "admin-form-responsive", viewport, metrics: { ...metrics, submitPosition } });
        await page.screenshot({ path: outputDir + "/news-form-" + viewport.width + ".png", fullPage: true });
    }
    await page.goto(baseURL + "/admin/news/event/add/", { waitUntil: "domcontentloaded" });
    await check(await page.locator("[data-admin-editor]").count() === 1,
        "Event editor does not use the custom form surface.");
    await check(await page.locator(".admin-editor-section").count() >= 4,
        "Event editor is missing its semantic sections.");
    await check(await page.locator("input[type=file]").count() === 1,
        "Event cover upload control is missing.");
    results.push({ label: "event-custom-editor", status: "passed" });

    await page.goto(baseURL + "/admin/halloffame/graduate/add/", { waitUntil: "domcontentloaded" });
    await check(await page.locator("[data-admin-editor]").count() === 1,
        "Graduate editor does not use the custom form surface.");
    await check(await page.locator(".inline-group .inline-related").count() >= 1,
        "Graduate contact editor is not rendered as a stacked record.");
    results.push({ label: "graduate-custom-editor-and-stacked-contacts", status: "passed" });

    await page.goto(baseURL + "/admin/core/homepageslide/", { waitUntil: "domcontentloaded" });
    await check(await page.locator("#changelist").count() === 1, "Homepage carousel administration list is missing.");
    const slideRows = page.locator("#result_list tbody tr");
    const importedSlideCount = await slideRows.count();
    await check(importedSlideCount >= 7, "Legacy homepage carousel slides were not imported into the database.");
    await slideRows.first().locator("a").first().click();
    await page.waitForLoadState("domcontentloaded");
    await check(await page.locator("#id_crop_y").getAttribute("type") === "range", "Per-slide vertical crop slider is missing.");
    await check(await page.locator("[data-homepage-slide-preview-image]").count() === 1, "Live carousel image preview is missing.");
    await page.locator("#id_crop_y").evaluate(node => { node.value = "72"; node.dispatchEvent(new Event("input", { bubbles: true })); node.dispatchEvent(new Event("change", { bubbles: true })); });
    const cropPreview = await page.locator("[data-homepage-slide-preview-image]").evaluate(node => ({
        position: getComputedStyle(node).objectPosition,
        label: document.querySelector("[data-homepage-slide-crop-value]")?.textContent,
    }));
    await check(cropPreview.position.includes("72%") && cropPreview.label === "72%", "Crop preview did not update: " + JSON.stringify(cropPreview));
    results.push({ label: "homepage-carousel-admin-import-and-crop-preview", status: "passed", importedSlides: importedSlideCount, cropPreview });
    await page.screenshot({ path: outputDir + "/homepage-slide-crop-editor.png", fullPage: true });

    await writeFile(outputDir + "/results.json", JSON.stringify(results, null, 2) + "\n", "utf8");
    console.log("ADMIN_VISUAL_SMOKE=" + JSON.stringify({ status: "passed", results }));
    await context.close();
} finally {
    await browser.close();
}
