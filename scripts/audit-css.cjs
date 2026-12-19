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

    let count = 0;
    for (const result of results) {
        const rejected = result.rejected || [];
        count += rejected.length;
        console.log("\nPotentially unused selectors in " + result.file + ":");
        if (rejected.length === 0) {
            console.log("  none");
            continue;
        }
        for (const selector of rejected) {
            console.log("  " + selector);
        }
    }
    console.log("\nPurgeCSS audit complete. " + count + " candidates require manual review; no CSS was modified.");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
