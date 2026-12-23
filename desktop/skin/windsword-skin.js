// WindSwordAI skin: runs before BBAI's own scripts.
// 1. Make Sapphire Night the default theme (BBAI keeps the user's choice in this localStorage key; we only set it once).
(function () {
  try {
    if (!localStorage.getItem("bbai_device_theme") && !localStorage.getItem("windsword_skin_seeded")) {
      localStorage.setItem("bbai_device_theme", "sapphire_night");
      localStorage.setItem("windsword_skin_seeded", "1");
    }
  } catch (e) { /* private mode: the CSS defaults already give the blue look */ }
})();
