const calendarRoot = document.getElementById("events-calendar");
const selectedYear = Number(calendarRoot?.dataset.selectedYear);
const selectedMonth = Number(calendarRoot?.dataset.selectedMonth);
const currentYear = Number(calendarRoot?.dataset.currentYear);
const years = (calendarRoot?.dataset.years || "")
    .split(",")
    .map(value => Number(value))
    .filter(Number.isFinite);

function selectDay(day) {
    const url = "/events/calendar/year/" + selectedYear + "/month/" + selectedMonth + "/day/" + day + "/";
    const params = new URLSearchParams(window.location.search);
    params.delete("page");
    const queryString = params.toString();
    window.location.href = url + (queryString ? "?" + queryString : "");
}

function selectMonth(month) {
    const url = "/events/calendar/year/" + selectedYear + "/month/" + month + "/";
    const params = new URLSearchParams(window.location.search);
    params.delete("page");
    params.delete("day");
    const queryString = params.toString();
    window.location.href = url + (queryString ? "?" + queryString : "");
}

function changeYear(direction) {
    const newYear = currentYear + direction;
    if (years.includes(newYear)) {
        const url = selectedMonth
            ? "/events/calendar/year/" + newYear + "/month/" + selectedMonth + "/"
            : "/events/calendar/year/" + newYear + "/";
        window.location.href = url;
    }
}

function resetCalendar() {
    window.location.href = "/events/calendar/";
}


document.querySelectorAll("[data-calendar-action]").forEach(control => {
    control.addEventListener("click", () => {
        const action = control.dataset.calendarAction;
        if (action === "change-year") changeYear(Number(control.dataset.direction));
        else if (action === "select-month") selectMonth(Number(control.dataset.month));
        else if (action === "select-day") selectDay(Number(control.dataset.day));
        else if (action === "reset") resetCalendar();
    });
});
