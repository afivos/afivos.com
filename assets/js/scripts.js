const nightSwitch = document.getElementById("darkMode");
let mode = localStorage.getItem("mode") || "day";

const applyMode = (mode) => {
    document.documentElement.setAttribute("user-color-mode", mode);
    if (nightSwitch) nightSwitch.setAttribute("aria-pressed", mode === "night" ? "true" : "false");
};

applyMode(mode);

if (nightSwitch) {
    nightSwitch.addEventListener("click", () => {
        mode = mode === "day" ? "night" : "day";
        localStorage.setItem("mode", mode);
        applyMode(mode);
    });
}

// About page: "More?" reveals the longer bio
const moreButton = document.getElementById("hiddenBioButton");
if (moreButton) {
    moreButton.addEventListener("click", () => {
        const text = document.getElementById("hiddenBioText");
        text.classList.add("active");
        moreButton.setAttribute("aria-expanded", "true");
        moreButton.style.display = "none";
        text.setAttribute("tabindex", "-1");
        text.focus();
    });
}
