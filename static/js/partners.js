(() => {
    const initializePartnerMap = () => {
        const mapElement = document.getElementById("partners-map");
        const dataElement = document.getElementById("partners-map-data");
        const status = document.getElementById("partners-map-status");
        const tilesLayer = mapElement?.querySelector(".partners-map-tiles");
        const markersLayer = mapElement?.querySelector(".partners-map-markers");
        const zoomInput = document.getElementById("partners-map-zoom");
        const zoomValue = document.getElementById("partners-map-zoom-value");
        const zoomIn = document.getElementById("partners-map-zoom-in");
        const zoomOut = document.getElementById("partners-map-zoom-out");
        const resetView = document.getElementById("partners-map-reset");
        if (!mapElement || !dataElement || !status || !tilesLayer || !markersLayer || !zoomInput) return;

        let cities;
        try {
            cities = JSON.parse(dataElement.textContent);
        } catch (error) {
            status.textContent = "Не удалось прочитать данные карты. Список организаций доступен ниже.";
            status.classList.add("is-visible");
            return;
        }

        const TILE = 256;
        const MIN_ZOOM = 2.5;
        const MAX_ZOOM = 6.5;
        let zoom = Number(zoomInput.value) / 100;
        let center = { lat: 57, lng: 90 };
        let drag = null;
        let generation = 0;
        const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
        const project = (lat, lng, z) => {
            const safeLat = clamp(lat, -85.05112878, 85.05112878);
            const world = TILE * Math.pow(2, z);
            const sin = Math.sin(safeLat * Math.PI / 180);
            return {
                x: (lng + 180) / 360 * world,
                y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world,
            };
        };
        const unproject = (x, y, z) => {
            const world = TILE * Math.pow(2, z);
            return {
                lng: x / world * 360 - 180,
                lat: 180 / Math.PI * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y / world)),
            };
        };

        let popupTrigger = null;
        const closePopup = (restoreFocus = true) => {
            mapElement.querySelector(".partner-map-popup")?.remove();
            const trigger = popupTrigger;
            popupTrigger = null;
            const cityName = trigger?.dataset.city;
            const focusTarget = trigger?.isConnected
                ? trigger
                : [...markersLayer.querySelectorAll(".partner-map-marker")]
                    .find(marker => marker.dataset.city === cityName);
            focusTarget?.setAttribute("aria-expanded", "false");
            if (restoreFocus && focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
        };

        const positionPopup = (popup, marker) => {
            const mapBounds = mapElement.getBoundingClientRect();
            const markerBounds = marker.getBoundingClientRect();
            const popupWidth = Math.min(360, Math.max(220, mapBounds.width - 32));
            popup.style.width = popupWidth + "px";
            popup.style.maxHeight = Math.max(140, mapBounds.height - 32) + "px";
            const markerX = markerBounds.left - mapBounds.left + markerBounds.width / 2;
            const markerY = markerBounds.top - mapBounds.top + markerBounds.height / 2;
            const popupHeight = popup.getBoundingClientRect().height;
            const gap = 14;
            const left = markerX + gap + popupWidth <= mapBounds.width - 16
                ? markerX + gap
                : Math.max(16, markerX - popupWidth - gap);
            const top = markerY - popupHeight - gap >= 16
                ? markerY - popupHeight - gap
                : Math.min(mapBounds.height - popupHeight - 16, markerY + gap);
            popup.style.left = Math.round(clamp(left, 16, Math.max(16, mapBounds.width - popupWidth - 16))) + "px";
            popup.style.top = Math.round(clamp(top, 16, Math.max(16, mapBounds.height - popupHeight - 16))) + "px";
        };
        document.addEventListener("keydown", event => {
            if (event.key !== "Escape" || !mapElement.querySelector(".partner-map-popup")) return;
            event.preventDefault();
            closePopup();
        });

        const render = () => {
            const rect = mapElement.getBoundingClientRect();
            const width = Math.max(1, rect.width);
            const height = Math.max(1, rect.height);
            const z = Math.floor(zoom);
            const scale = Math.pow(2, zoom - z);
            const worldTiles = Math.pow(2, z);
            const centerPoint = project(center.lat, center.lng, z);
            const left = centerPoint.x - width / (2 * scale);
            const right = centerPoint.x + width / (2 * scale);
            const top = centerPoint.y - height / (2 * scale);
            const bottom = centerPoint.y + height / (2 * scale);
            const startX = Math.floor(left / TILE) - 1;
            const endX = Math.floor(right / TILE) + 1;
            const startY = Math.max(0, Math.floor(top / TILE) - 1);
            const endY = Math.min(worldTiles - 1, Math.floor(bottom / TILE) + 1);
            const currentGeneration = ++generation;
            window.partnerMapTilesReady = false;
            let pending = 0;
            let loaded = 0;
            let failed = 0;
            tilesLayer.replaceChildren();

            for (let ty = startY; ty <= endY; ty += 1) {
                for (let tx = startX; tx <= endX; tx += 1) pending += 1;
            }
            const finishTile = ok => {
                if (currentGeneration !== generation) return;
                if (ok) loaded += 1;
                else failed += 1;
                if (loaded + failed === pending) {
                    window.partnerMapTilesReady = loaded > 0;
                    status.textContent = loaded === pending
                        ? cities.length + " городов · " + cities.reduce((sum, city) => sum + city.companies.length, 0) + " организаций"
                        : loaded
                            ? "Часть картографических тайлов недоступна. Список организаций доступен ниже."
                            : "Не удалось загрузить карту. Список организаций доступен ниже.";
                    status.classList.add("is-visible");
                    if (loaded) window.dispatchEvent(new CustomEvent("partners-map-tiles-ready", {
                        detail: { zoom, loadedTiles: loaded, failedTiles: failed },
                    }));
                }
            };

            for (let ty = startY; ty <= endY; ty += 1) {
                for (let tx = startX; tx <= endX; tx += 1) {
                    const wrappedX = ((tx % worldTiles) + worldTiles) % worldTiles;
                    const image = document.createElement("img");
                    image.className = "partners-map-tile";
                    image.alt = "";
                    image.draggable = false;
                    image.decoding = "async";
                    image.src = "https://tile.openstreetmap.org/" + z + "/" + wrappedX + "/" + ty + ".png";
                    image.style.width = (TILE * scale) + "px";
                    image.style.height = (TILE * scale) + "px";
                    image.style.left = ((tx * TILE - centerPoint.x) * scale + width / 2) + "px";
                    image.style.top = ((ty * TILE - centerPoint.y) * scale + height / 2) + "px";
                    image.addEventListener("load", () => finishTile(true), { once: true });
                    image.addEventListener("error", () => finishTile(false), { once: true });
                    tilesLayer.appendChild(image);
                }
            }

            markersLayer.replaceChildren();
            cities.forEach(city => {
                const point = project(city.lat, city.lng, z);
                let dx = point.x - centerPoint.x;
                if (dx > TILE * worldTiles / 2) dx -= TILE * worldTiles;
                if (dx < -TILE * worldTiles / 2) dx += TILE * worldTiles;
                const marker = document.createElement("button");
                marker.type = "button";
                marker.className = "partner-map-marker";
                marker.dataset.city = city.city;
                marker.style.left = (width / 2 + dx * scale) + "px";
                marker.style.top = (height / 2 + (point.y - centerPoint.y) * scale) + "px";
                marker.textContent = String(city.companies.length);
                marker.title = city.city;
                marker.setAttribute("aria-label", city.city + ": " + city.companies.length + " организаций");
                marker.dataset.city = city.city;
                marker.setAttribute("aria-haspopup", "dialog");
                marker.setAttribute("aria-expanded", "false");
                marker.addEventListener("click", () => {
                    closePopup(false);
                    popupTrigger = marker;
                    marker.setAttribute("aria-expanded", "true");
                    const popup = document.createElement("section");
                    popup.className = "partner-map-popup";
                    popup.setAttribute("role", "dialog");
                    popup.setAttribute("aria-modal", "false");
                    popup.setAttribute("aria-labelledby", "partner-map-popup-title");
                    const close = document.createElement("button");
                    close.type = "button";
                    close.className = "partner-map-popup-close";
                    close.setAttribute("aria-label", "Закрыть список партнёров");
                    close.textContent = "×";
                    close.addEventListener("click", () => closePopup());
                    const heading = document.createElement("h3");
                    heading.id = "partner-map-popup-title";
                    heading.textContent = city.city;
                    const list = document.createElement("ul");
                    list.setAttribute("aria-label", "Организации города " + city.city);
                    city.companies.forEach(company => {
                        const item = document.createElement("li");
                        item.textContent = company;
                        list.appendChild(item);
                    });
                    popup.append(close, heading, list);
                    mapElement.appendChild(popup);
                    positionPopup(popup, marker);
                    close.focus({ preventScroll: true });
                });
                markersLayer.appendChild(marker);
            });
            if (popupTrigger) {
                const activeCity = popupTrigger.dataset.city;
                const currentTrigger = [...markersLayer.querySelectorAll(".partner-map-marker")]
                    .find(marker => marker.dataset.city === activeCity);
                if (currentTrigger) {
                    popupTrigger = currentTrigger;
                    popupTrigger.setAttribute("aria-expanded", "true");
                    const popup = mapElement.querySelector(".partner-map-popup");
                    if (popup) positionPopup(popup, currentTrigger);
                }
            }
        };

        const updateZoom = () => {
            zoom = clamp(Number(zoomInput.value) / 100, MIN_ZOOM, MAX_ZOOM);
            zoomValue.value = Math.round(Math.pow(2, zoom - 3) * 100) + "%";
            zoomValue.textContent = zoomValue.value;
            zoomInput.setAttribute("aria-valuetext", zoomValue.value);
            render();
        };
        zoomInput.addEventListener("input", updateZoom);
        const changeZoom = delta => {
            zoomInput.value = String(clamp(Number(zoomInput.value) + delta, 250, 650));
            updateZoom();
        };
        zoomIn?.addEventListener("click", () => changeZoom(20));
        zoomOut?.addEventListener("click", () => changeZoom(-20));
        resetView?.addEventListener("click", () => {
            center = { lat: 57, lng: 90 };
            zoomInput.value = "300";
            closePopup(false);
            updateZoom();
        });
        mapElement.addEventListener("wheel", event => {
            if (event.ctrlKey || event.metaKey) return;
            event.preventDefault();
            zoomInput.value = String(clamp(Number(zoomInput.value) + (event.deltaY < 0 ? 20 : -20), 250, 650));
            updateZoom();
        }, { passive: false });
        mapElement.addEventListener("pointerdown", event => {
            if (event.target.closest("button,input,.partners-map-popup,.partners-map-controls,.partners-map-attribution")) return;
            drag = { x: event.clientX, y: event.clientY, center: { ...center } };
            mapElement.setPointerCapture(event.pointerId);
            mapElement.classList.add("is-dragging");
        });
        mapElement.addEventListener("pointermove", event => {
            if (!drag) return;
            const z = Math.floor(zoom);
            const scale = Math.pow(2, zoom - z);
            const origin = project(drag.center.lat, drag.center.lng, z);
            const next = unproject(origin.x - (event.clientX - drag.x) / scale,
                origin.y - (event.clientY - drag.y) / scale, z);
            center = { lat: clamp(next.lat, -80, 80), lng: next.lng };
            render();
        });
        const stopDrag = () => { drag = null; mapElement.classList.remove("is-dragging"); };
        mapElement.addEventListener("pointerup", stopDrag);
        mapElement.addEventListener("pointercancel", stopDrag);
        window.addEventListener("resize", render, { passive: true });

        window.partnerMap = {
            getZoom: () => zoom,
            setZoom: value => {
                zoomInput.value = String(Math.round(clamp(value, MIN_ZOOM, MAX_ZOOM) * 100));
                updateZoom();
            },
            getCenter: () => ({ ...center }),
            setCenter: value => { center = { ...value }; render(); },
        };
        window.partnerMapReady = true;
        window.partnerMapTilesReady = false;
        updateZoom();
        window.dispatchEvent(new CustomEvent("partners-map-ready", { detail: { cities: cities.length } }));
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initializePartnerMap, { once: true });
    } else {
        initializePartnerMap();
    }
})();
