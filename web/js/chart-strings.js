// English strings of the editable charts (chart-ui.js, chart-compare.js, chart-kinetics.js); merged into i18n.js's
// table (keys start with "ch" or "help_charts").
export const strings = {
  chEdit: "Edit chart", chEditTitle: "Edit chart", chExport: "Export", chPreview: "Chart preview",
  chSvg: "SVG (vector)", chPng: "PNG ({dpi} dpi)", chCsv: "Data (.csv)", chCopyData: "Copy data",
  chCopied: "{n} row(s) copied as CSV.", chRendering: "Rendering the chart…",
  chTooLarge: "The PNG would be {w} × {h} pixels: reduce the size or the resolution.",
  chEmpty: "Nothing to plot: every condition is hidden.",
  chCompareNote: "These options apply to every comparison plot of this experiment and are saved with it (and in its backups).",
  chKineticsNote: "These options apply to this chart in every series of the experiment and are saved with it (and in its backups).",
  chText: "Text", chTitle: "Title", chXLabel: "X-axis label", chYLabel: "Y-axis label (with units)",
  chHide: "hide", chHideText: "Leave out this text (an empty field means the default text)",
  chFont: "Font", chFontSize: "Font size (px)",
  chFont_sans: "System sans-serif", chFont_arial: "Arial", chFont_helvetica: "Helvetica", chFont_times: "Times New Roman", chFont_georgia: "Georgia", chFont_mono: "Courier (monospace)",
  chChart: "Chart", chType: "Type",
  chType_bars: "Bars + dots", chType_dots: "Dots + mean ± error", chType_box: "Box plot + dots",
  chType_both: "Points and lines", chType_points: "Points", chType_lines: "Lines",
  chErrors: "Error bars", chErr_sd: "SD", chErr_sem: "SEM", chErr_ci: "95% confidence interval", chErr_none: "None",
  chBoxHint: "Box plots show the median, quartiles and whiskers (1.5 × IQR) instead of error bars.",
  chStars: "Significance stars", chNLabels: "n under each condition", chTechReps: "Technical replicates (small dots)",
  chPlateLine: "Plate-size line", chFit: "Fit line", chWindow: "Fit window (shaded)", chMarkers: "Lag and coverage markers",
  chColorByTime: "Colour points by time",
  chYAxis: "Y axis", chRange: "Range", chAuto: "auto", chManual: "From – to", chFrom: "From", chTo: "To",
  chZero: "Start at zero", chLog: "Log scale", chBarsLinear: "Bars need a linear axis that starts at zero: choose dots or a box plot for a log scale.",
  chTicks: "Ticks (about)", chDecimals: "Decimals",
  chConditions: "Conditions", chLayers: "Layers", chPalette: "Colours",
  chPal_theme: "App colours", chPal_okabe: "Okabe–Ito (colour-blind safe)", chPal_tol: "Tol bright (colour-blind safe)", chPal_viridis: "Viridis", chPal_grey: "Greyscale",
  chMarker: "Marker", chMarker_circle: "● circle", chMarker_square: "■ square", chMarker_triangle: "▲ triangle", chMarker_diamond: "◆ diamond",
  chShow: "Show", chColor: "Colour", chResetColor: "Back to the palette colour", chMoveUp: "Move up", chMoveDown: "Move down",
  chOrderHint: "Untick to hide a condition; drag the rows (or use ↑ ↓) to change the order.",
  chLegend: "Legend",
  chLegend_none: "None", "chLegend_top-right": "Top right", "chLegend_top-left": "Top left", "chLegend_bottom-right": "Bottom right",
  "chLegend_bottom-left": "Bottom left", chLegend_right: "Right, outside", chLegend_bottom: "Below the chart",
  chSize: "Size and export", chWidth: "Width (px)", chHeight: "Height (px)", chAspect: "Aspect ratio", chAspectFree: "Free",
  chDpi: "PNG resolution (dpi)", chBackground: "Background", chTransparent: "Transparent",
  chSizeInfo: "{w} × {h} px (≈ {mw} × {mh} mm at 96 px per inch) · PNG {pw} × {ph} px at {dpi} dpi",
  chReset: "Reset to defaults",
  chFrames: "Frames", chLine: "Line through the frames", chFitLine: "Linear fit", chFitWindow: "Fit window", chMedian: "median",
  help_charts_title: "Editing and exporting charts",
  help_charts_html: `<p>Every chart (the comparison vs control plots and the kinetics charts of a time series) has two buttons under it: <b>✎ Edit chart</b> and <b>⤓ Export</b>.</p>
  <ul>
    <li><b>Edit chart</b> opens the options with a live preview of the exported file: title, axis labels (write the units in them), font and size; chart type (<b>bars + dots</b>, <b>dots + mean ± error</b> or <b>box plot</b> for comparisons; points, lines and fit line for kinetics); <b>error bars</b> as SD, SEM or 95% confidence interval; the y range (automatic, or from–to), start at zero, <b>log scale</b> (not for bars), number of ticks and decimals.</li>
    <li><b>Conditions</b>: untick one to hide it, drag the rows (or ↑ ↓) to reorder them, and pick a colour and a marker for each. The palettes include two colour-blind-safe sets (Okabe–Ito, Tol) and greyscale. ↺ goes back to the palette colour. Significance stars, n labels, technical replicates, the plate-size line and the legend position can be switched on or off.</li>
    <li>The options are saved with the experiment (they apply to every comparison plot, or to that kinetics chart in every series) and are kept in backups. <b>Reset to defaults</b> goes back to the original chart.</li>
    <li><b>Export</b>: <b>SVG</b> is a vector file for Illustrator, Inkscape or a journal, with fixed colours (the same in light and dark mode) and a common sans-serif font as fallback; <b>PNG</b> is drawn at the resolution chosen in the options (300 dpi by default; the file records it). The size is set in pixels at 96 per inch: 600 px is about 159 mm.</li>
    <li><b>Copy data</b> puts the plotted values on the clipboard as CSV (paste them into a spreadsheet or plotting program); <b>Data (.csv)</b> downloads them. For comparisons: the mean, the error interval drawn, n, adjusted p and stars of each condition and every biological replicate (and plate); for kinetics: time, value and fitted value of every frame.</li>
  </ul>`,
};
