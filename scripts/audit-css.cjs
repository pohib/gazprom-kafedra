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
        ".from-blue-custom",
        ".text-4-circles",
        /* Responsive utility combinations are present in the corresponding Django templates.
           PurgeCSS does not resolve the escaped Tailwind breakpoint colon in these selectors. */
        ".homepage-content #location-block .flex.flex-col.md\\:flex-row",
        ".homepage-content #places-block .flex.flex-col.sm\\:flex-row",
        "#plan-page > .flex.flex-col.md\\:flex-row",
        ".plan-table-section .md\\:hidden details",
        ".plan-table-section .md\\:hidden details summary",
        ".plan-table-section .md\\:hidden details[open] summary",
        ".plan-table-section .md\\:hidden details > div > div",
        /* Legacy compatibility hooks retained for previously rendered content. */
        ".snap > div:nth-child(2) > img",
        ".snap",
        ".snap::-webkit-scrollbar",
        ".snap > div",
        ".gradient-overlay",
        ".gradient-text",
        ".professor-btn",
        ".professor-btn.active",
        ".professor-btn:not(.active)",
        ".professor-info",
        ".professor-info .icon",
        ".professor-section",
        ".professor-photo",
        ".professor-details",
        ".professor-details img",
        ".professor-details p",
        ".professor-details h2",
        ".professor-section h3",
        ".professor-section p",
        ".professor-section ul",
        ".professor-section ul li",
        ".h-custom",
        ".text-gray-702",
        ".absolute.bottom-2",
        ".carousel-dot",
        ".carousel-dot:hover",
        ".carousel-dot-active",
        ".homepage-study-mode",
        ".professor-modal[x-transition\\:enter-start]",
        ".professor-modal[x-transition\\:leave-end]",
        ".homepage-carousel-dots button.is-active",
        '.homepage-carousel-slide[aria-hidden="true"]',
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
            .filter((selector) => !selector.startsWith("@") && !reviewedSelectors.has(selector));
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
