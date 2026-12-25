(() => {
    const initializePartnerMap = () => {
        const mapElement = document.getElementById("partners-map");
        const dataElement = document.getElementById("partners-map-data");
        const status = document.getElementById("partners-map-status");
        if (!mapElement || !dataElement || !status) return;

        if (!window.L) {
            status.textContent = "Не удалось загрузить карту. Список организаций доступен ниже.";
            status.classList.add("is-visible");
            return;
        }

        let cities;
        try {
            cities = JSON.parse(dataElement.textContent);
        } catch (error) {
            status.textContent = "Не удалось прочитать данные карты. Список организаций доступен ниже.";
            status.classList.add("is-visible");
            return;
        }

        try {
            const map = L.map(mapElement, {
                scrollWheelZoom: false,
                zoomControl: true,
                minZoom: 2,
                maxZoom: 12,
                zoomSnap: 0.5,
                zoomDelta: 0.5,
                preferCanvas: true,
            });
            window.partnerMap = map;

            const tileLayer = L.tileLayer("https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png", {
                maxZoom: 19,
                subdomains: "abc",
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors · Style by <a href="https://www.hotosm.org/" target="_blank" rel="noopener noreferrer">Humanitarian OpenStreetMap Team</a> · Hosted by <a href="https://openstreetmap.fr/" target="_blank" rel="noopener noreferrer">OpenStreetMap France</a>',
            });
            tileLayer.on("loading", () => {
                window.partnerMapTilesReady = false;
            });
            tileLayer.on("load", () => {
                window.partnerMapTilesReady = true;
                status.textContent = cities.length + " городов · "
                    + cities.reduce((sum, city) => sum + city.companies.length, 0)
                    + " организаций";
                status.classList.add("is-visible");
                window.dispatchEvent(new CustomEvent("partners-map-tiles-ready", {
                    detail: { zoom: map.getZoom() },
                }));
            });
            tileLayer.on("tileerror", () => {
                status.textContent = "Часть картографических тайлов недоступна. Список организаций доступен ниже.";
                status.classList.add("is-visible");
            });
            tileLayer.addTo(map);

            const bounds = [];
            cities.forEach((city) => {
                const count = city.companies.length;
                const icon = L.divIcon({
                    className: "partner-map-marker-shell",
                    html: '<span class="partner-map-marker" aria-hidden="true">' + count + "</span>",
                    iconSize: [42, 42],
                    iconAnchor: [21, 21],
                });
                const marker = L.marker([city.lat, city.lng], {
                    icon,
                    title: city.city + ": " + count + " организаций",
                    alt: city.city,
                    keyboard: true,
                }).addTo(map);

                const popup = document.createElement("div");
                popup.className = "partner-map-popup";
                const heading = document.createElement("h3");
                heading.textContent = city.city;
                const list = document.createElement("ul");
                city.companies.forEach((company) => {
                    const item = document.createElement("li");
                    item.textContent = company;
                    list.appendChild(item);
                });
                popup.append(heading, list);
                marker.bindPopup(popup, { maxWidth: 320, minWidth: 210, closeButton: true });
                marker.bindTooltip(city.city, {
                    direction: "top",
                    offset: [0, -18],
                    className: "partner-map-tooltip",
                });
                bounds.push([city.lat, city.lng]);
            });

            const fitMapToPartners = () => {
                map.invalidateSize({ pan: false });
                if (window.matchMedia("(max-width: 640px)").matches) {
                    map.setView([57, 78], 3.5, { animate: false });
                } else {
                    map.fitBounds(bounds, { padding: [28, 28], maxZoom: 5 });
                }
            };
            fitMapToPartners();
            L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);
            map.whenReady(() => {
                window.partnerMapReady = true;
                window.dispatchEvent(new CustomEvent("partners-map-ready", {
                    detail: { cities: cities.length },
                }));
            });
            window.addEventListener("resize", fitMapToPartners, { passive: true });
            window.requestAnimationFrame(() => window.requestAnimationFrame(fitMapToPartners));
            window.setTimeout(fitMapToPartners, 160);
        } catch (error) {
            status.textContent = "Не удалось инициализировать карту. Список организаций доступен ниже.";
            status.classList.add("is-visible");
            console.error("Partner map initialization failed:", error);
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initializePartnerMap, { once: true });
    } else {
        initializePartnerMap();
    }
})();
