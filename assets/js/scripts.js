// Light/dark switch. The saved choice is applied in the page <head>
// before anything is drawn; this file only handles the button.
(function () {
	var root = document.documentElement;
	var toggle = document.getElementById("themeToggle");
	if (!toggle) return;

	function set(theme, save) {
		root.dataset.theme = theme;
		toggle.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
		if (save) {
			try { localStorage.setItem("theme", theme); } catch (e) {}
		}
	}

	set(root.dataset.theme || "light", false);

	toggle.addEventListener("click", function () {
		set(root.dataset.theme === "dark" ? "light" : "dark", true);
	});

	// Follow the system setting until the person picks one themselves
	var saved = null;
	try { saved = localStorage.getItem("theme"); } catch (e) {}
	if (!saved && window.matchMedia) {
		matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function (e) {
			set(e.matches ? "dark" : "light", false);
		});
	}
})();
