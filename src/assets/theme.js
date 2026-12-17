// Apply the preference before CSS paints. The default follows the OS.
try {
  const saved = localStorage.getItem("theme");
  if (saved) document.documentElement.dataset.theme = saved;
} catch {
  // Storage can be disabled.
}
