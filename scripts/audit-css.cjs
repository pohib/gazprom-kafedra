const path = require("node:path");

const toolsRoot = process.env.CSS_TOOLS_PATH;
if (!toolsRoot) {
    throw new Error("CSS_TOOLS_PATH must point to the temporary npm tools directory.");
}

const { PurgeCSS } = require(path.join(toolsRoot, "node_modules", "purgecss"));

(async () => {
    const results = await new PurgeCSS().purge({
        content: [
            "templates/**/*.html",
            "static/js/**/*.js",
            "static/admin/js/**/*.js"
        ],
        css: [
            "static/css/navbar.css",
            "static/css/styles.css"
        ],
        rejected: true,
        safelist: {
            standard: [
                "active",
                "hidden",
                "is-empty",
                "modal-open",
                "news-modal-open",
                "no-scroll",
                "open",
                "show"
            ]
        }
    });

    const reviewedSelectors = new Set([
        ".arrow-down",
        ".homepage-carousel-dots button.is-active",
        ".homepage-carousel-slide[aria-hidden=\"true\"]",
        ".homepage-carousel-modal",
        '#zoom-value[style*="scale(1)"]',
        '#map-zoom-wrapper[style*="scale(2"] .map-marker:hover',
        ".popover.map-popover.hiding",
        "#map-zoom-wrapper .popover.map-popover.hiding",
        "#map-zoom-wrapper.scale-marker .popover.map-popover.hiding",
        ".map-container .popover.map-popover.popover-bottom",
        ".map-container .popover.map-popover.popover-top",
        "textarea",
        "textarea:focus",
        '.news-card-image[data-crop-position="bottom"]',
        ...Array.from(
            { length: 21 },
            (_, index) => '.news-card-image[data-crop-position="' + (index * 5) + '%"]'
        )
    ]);

    let count = 0;
    for (const result of results) {
        const rejected = (result.rejected || [])
            .map((selector) => selector.trim())
            .filter((selector) => !reviewedSelectors.has(selector));
        count += rejected.length;
        console.log("\\nPotentially unused selectors in " + result.file + ":");
        if (rejected.length === 0) {
            console.log("  none");
            continue;
        }
        for (const selector of rejected) {
            console.log("  " + selector);
        }
    }

    console.log(
        "\\nPurgeCSS audit complete. " +
        reviewedSelectors.size +
        " dynamic or generic selectors are explicitly reviewed."
    );
    if (count > 0) {
        console.error(count + " unreviewed potentially unused selectors found.");
        process.exitCode = 1;
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
