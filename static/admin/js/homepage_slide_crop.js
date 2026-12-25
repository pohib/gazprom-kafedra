(() => {
    const init = () => {
        const range = document.getElementById("id_crop_y");
        const file = document.getElementById("id_image");
        const preview = document.querySelector("[data-homepage-slide-preview]");
        const output = document.querySelector("[data-homepage-slide-crop-value]");
        const image = preview?.querySelector("[data-homepage-slide-preview-image]");
        if (!range || !preview || !output || !image) return;

        const update = () => {
            const y = Math.max(0, Math.min(100, Number(range.value) || 0));
            image.style.objectPosition = "center " + y + "%";
            output.value = y + "%";
            output.textContent = y + "%";
            preview.style.setProperty("--slide-crop-y", y + "%");
        };

        range.addEventListener("input", update);
        range.addEventListener("change", update);
        update();

        file?.addEventListener("change", () => {
            const selected = file.files?.[0];
            if (!selected || !selected.type.startsWith("image/")) return;
            const url = URL.createObjectURL(selected);
            image.onload = () => URL.revokeObjectURL(url);
            image.src = url;
            image.hidden = false;
            update();
        });
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init, { once: true });
    } else {
        init();
    }
})();
