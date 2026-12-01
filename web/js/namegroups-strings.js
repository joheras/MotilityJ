// English strings of the metadata-from-names dialog and of grouping (js/namegroups.js, js/namegroups-ui.js); merged into
// i18n.js's table (keys start with "ng" or "help_names").
export const strings = {
  ngButton: "Names → metadata", ngButtonHint: "Fill strain, replicate, agar %… from the file names",
  ngTitle: "Metadata from file names",
  ngLead: "Each {field} takes one part of the file name; separators (space, -, _, .) do not matter, and a letter after a number starts a new part (“G103a” → “G103”, “a”).",
  ngTemplate: "Name template",
  ngProposed: "Proposed: {tpl}", ngUseProposed: "Use the proposal",
  ngPlaceholders: "Fields", ngSyntax: "{_} skips a part, [text] is optional text, * any number of parts, “(2)” copy suffixes are ignored. Advanced: a regular expression with named groups, e.g. re:^(?<strain>G\\d+)(?<bioRep>[a-c])",
  ngMatched: "{m} of {n} names match", ngMatchedNone: "No name matches this template",
  ngApplyFields: "Fill in", ngOverwrite: "Overwrite values typed by hand",
  ngOverwriteHint: "Without it, values you typed (or bulk-edited) are kept; values filled from names before are updated.",
  ngColFile: "File", ngNoMatch: "does not match",
  ngKept: "kept (typed by hand: {v})", ngWillOverwrite: "replaces {v}",
  ngApply: "Apply to {n} images", ngNothing: "Nothing to change",
  ngApplied: "Metadata filled from the names of {n} images", ngUndo: "Undo names → metadata", ngUndoHint: "Restore the metadata from before the last “Names → metadata” ({n} images)",
  ngUndone: "Metadata restored for {n} images",
  ngShowingFirst: "Showing the first {n} names",
  ngErr_empty: "Write a template, e.g. {strain} {bioRep} {agarPct}", ngErr_field: "Unknown field {{d}}", ngErr_duplicate: "{{d}} is used twice",
  ngErr_noFields: "The template needs at least one {field}", ngErr_brace: "Unbalanced braces or brackets", ngErr_regex: "Invalid regular expression: {d}",
  ngOfferTitle: "These file names share a structure",
  ngOffer: "{n} new images look like {tpl} ({example}). Fill their metadata from the names?",
  ngOfferButton: "Review and fill in", ngDismiss: "Dismiss",
  // grouping
  ngGroupBy: "Group by", ngGroupNone: "No grouping", ngGroup_namePrefix: "Name prefix", ngGroup_nameTemplate: "Name template sample",
  ngGroupTemplateHint: "Strain, agar %… parsed with the experiment's name template (replicates left out). Set it with “Names → metadata”.",
  ngSort: "Sort groups", ngSort_key: "by name", ngSort_n: "by size", ngSort_area: "by mean area", ngSort_diameter: "by mean diameter",
  ngSortDir: "Reverse the order",
  ngNotSet: "(not set)", ngGroupN: "n = {n}",
  ngGroupCounts: "{c} complete · {i} incomplete", ngGroupPending: "{n} pending",
  ngGroupArea: "area {m}", ngGroupDiam: "Ø {m}",
  ngGroupPhenotype: "{label} ({agree}/{n})",
  ngCollapse: "Show or hide this group", ngSelectGroup: "Select the images of {g}",
  ngNGroups: "{n} groups",
  sheetGroups: "Groups",
  help_names_title: "File names and groups",
  help_names_html: `<p>Plate photos are often named after the sample, e.g. <code>G062 a 0.5.jpg</code> or <code>G103a-0.3.jpg</code>: strain, biological replicate and agar %. <b>Names → metadata</b> (Results table) reads these values into the metadata.</p>
  <ul>
    <li>The app splits each name into parts on spaces, <code>-</code>, <code>_</code> and <code>.</code>, and where a letter follows a number (<code>G103a</code> → <code>G103</code>, <code>a</code>; <code>PA14</code> and <code>PAO1</code> stay whole). <code>0.3</code> and <code>0,3</code> are numbers, <code>24h</code> or <code>30min</code> are times in hours, and copy suffixes such as <code>(2)</code> are ignored.</li>
    <li>It proposes a <b>template</b> from the most common structure, e.g. <code>{strain} {bioRep} {agarPct}</code>. Edit it if needed: each <code>{field}</code> takes one part (<code>strain</code>, <code>condition</code>, <code>bioRep</code>, <code>techRep</code>, <code>incubationTimeH</code>, <code>agarPct</code>, <code>assayType</code>, <code>medium</code>, <code>incubationTempC</code>, <code>notes</code>); <code>{_}</code> skips a part, <code>[in]</code> is optional text, <code>*</code> any number of parts. Number fields only accept numbers. A concentration can go in <code>{condition}</code>. Power users can write a regular expression with named groups: <code>re:^(?&lt;strain&gt;G\\d+)\\s*(?&lt;bioRep&gt;[a-c])</code>.</li>
    <li>The preview shows the value of each image. Tick the fields to fill in. Values you typed (or bulk-edited) are <b>kept</b> unless you tick <b>Overwrite</b>; values filled from names before are updated. <b>Undo</b> restores the metadata from before the last run.</li>
    <li>After importing two or more images whose names share a structure, the app offers to do this.</li>
  </ul>
  <p><b>Group by</b> (above the Results table) splits the table, the phone list and the image gallery into collapsible groups: by strain, condition, any metadata field, the <b>name prefix</b> (first letters-and-digits part, e.g. <code>G062</code>) or the <b>name template sample</b> (all template fields except replicates, e.g. <code>G062 · 0.5</code>). Each group header shows n, complete and incomplete plates, mean ± SD (sample SD) of the area and the equivalent diameter of the analysed images, and the majority phenotype when phenotype rules are active. Groups can be sorted by name, size, mean area or mean diameter; strains written with different case are one group. The choice is saved with the experiment. Tick a group's box to select its images for ✎ Bulk edit.</p>
  <p>Exports: with a grouping, the tidy CSV/Excel data has <code>group_by</code> and <code>group</code> columns and the Excel workbook a <b>Groups</b> sheet with the summary of each group.</p>`,
};
