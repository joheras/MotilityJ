// English strings of Drive synchronisation and sharing (sync-ui.js, pages/open.js) and of the legal links;
// merged into i18n.js's table (keys start with "sync", "share", "open", "legal" or "help_sync"/"help_sharing").
export const strings = {
  // status
  sync_off: "Not synchronised", sync_pending: "Changes not yet in Drive", sync_syncing: "Synchronising…",
  sync_synced: "Synchronised", sync_conflict: "Conflict: another version was replaced", sync_error: "Sync error",
  sync_access: "Some files are not accessible yet",
  syncShort_pending: "Pending", syncShort_syncing: "Syncing", syncShort_synced: "Synced", syncShort_conflict: "Conflict",
  syncShort_error: "Error", syncShort_access: "Access", syncShort_off: "Off",
  syncReadOnly: "Read-only", syncReadOnlyHint: "Shared with you as a reader: your changes stay on this device and are replaced by the owner's.",
  syncSharedBy: "Shared with you", syncWriter: "Shared with you (can edit)",
  syncLast: "Last synchronised {when}", syncNever: "Never synchronised",

  // dialogs
  syncTitle: "Google Drive sync", syncButton: "Sync", syncButtonHint: "Synchronise experiments with Google Drive",
  syncThis: "Synchronise this experiment with Google Drive",
  syncThisHint: "Keeps a copy in MotilityJ/Experiments in your Drive (images once, then only the changes) and brings the changes made on your other computers.",
  syncAllLabel: "Synchronise all experiments", syncAllHint: "On by default: once Google Drive is connected, every experiment of this browser, including new ones, is kept in Drive and on your other computers, and experiments shared with you are announced. Turn it off to choose experiment by experiment.",
  syncNow: "Sync now", syncNowRunning: "Synchronising with Google Drive…", syncDone: "Synchronised with Google Drive.",
  syncDoneErrors: "Synchronised; {n} experiment(s) had errors.", syncStop: "Stop synchronising",
  syncStopConfirm: "Stop synchronising “{name}” on this device? Nothing is deleted: the copy in Google Drive and on other computers stays.",
  syncStopped: "This experiment is no longer synchronised on this device.",
  syncConflicts: "Versions replaced by this computer's edits ({n})",
  syncConflictsLead: "When something was edited both here and on another computer, the version edited here is the one kept and uploaded. The versions it replaced are listed here (up to the last 5 of each image) in case you need one back.",
  syncConflictItem: "{name}: kept the version from {kept}; replaced the one from {from}.",
  syncKeptLocal: "this device", syncKeptRemote: "{device}", syncAnotherDevice: "another device",
  syncRestore: "Use this version instead", syncDismiss: "Clear the list", syncRestored: "The other version was restored; it will be synchronised.",
  syncAccessLead: "Google only lets MotilityJ open the Drive files you choose. Choose the files of this experiment in the next window (select all of them).",
  syncGrantAccess: "Choose the files…", syncMissing: "{n} file(s) of this experiment are not accessible yet.",
  syncExperiments: "Synchronised experiments", syncNoneYet: "No experiment is synchronised yet. Open an experiment and use ☁ Sync, or turn on “Synchronise all experiments”.",
  syncOpenShared: "Open a shared experiment…", syncOpenSharedHint: "Open an experiment that someone shared with you through Google Drive",
  syncNotConnected: "Connect Google Drive to synchronise.", syncDeleteNote: "It is synchronised with Google Drive: it will also be removed from your other computers (the files stay in Drive).",
  syncErrorLabel: "Error: {msg}",

  // shared with me
  invitesTitle: "Shared with you ({n})", inviteFrom: "{from} shared “{name}” with you.", inviteNoFrom: "“{name}” was shared with you.",
  inviteAdd: "Add to my experiments", inviteIgnore: "Ignore", inviteSee: "See it",
  inviteNeedsLink: "Google has not given MotilityJ access to that experiment yet: open the link of the sharing e-mail.",

  // sharing
  shareTitle: "Share", shareButtonHint: "Share this experiment with other people through Google Drive", shareOpen: "Share this experiment…", shareLead: "People you add get an e-mail from Google with access to this experiment's folder in Drive, and open it in their MotilityJ with the link below.",
  shareEmail: "E-mail", shareRole: "Permission", shareReader: "Can view", shareWriter: "Can edit",
  shareMessage: "Message (optional)", shareButton: "Share", shareDone: "Shared with {email}.",
  sharePeople: "People with access", shareNone: "Not shared with anyone.", shareRemove: "Remove access",
  shareRemoveConfirm: "Remove the access of {email}?", shareLink: "Link to open it in MotilityJ", shareCopy: "Copy link",
  shareCopied: "Link copied.", shareNeedsSync: "Synchronise the experiment first: it is shared through its folder in Drive.",
  shareNeedsOwner: "Only the owner can share this experiment.", shareInvalidEmail: "Type a valid e-mail address.",
  shareDefaultMessage: "I shared a MotilityJ experiment with you. Open it in MotilityJ: {link}",
  shareOwner: "owner", shareNoPicker: "Opening shared experiments needs the Google Picker, which is not configured in this installation (see docs/google-drive.md).",

  // open page (#/open/<folderId>)
  openTitle: "Open a shared experiment",
  openLead: "Someone shared a MotilityJ experiment with you through Google Drive. Google lets MotilityJ open only the Drive files you choose, so the next steps ask you to choose it.",
  openStep1: "Connect your Google Drive (the account the experiment was shared with).",
  openStep2: "In the Google window, choose the experiment (one file named “<experiment>.motilityj”).",
  openStep3: "MotilityJ loads the whole experiment and keeps it up to date.",
  openChoose: "Choose the experiment…", openAdded: "“{name}” was added to your experiments.", openOpenIt: "Open the experiment",
  openLoading: "Loading “{name}” from Google Drive…", openLoadingN: "Loading “{name}” from Google Drive… {i} / {n} images",
  openNotExperiment: "That folder is not a MotilityJ experiment.",

  // legal
  legalPrivacy: "Privacy policy", legalTerms: "Terms of use",
  driveNoticeTitle: "Connect Google Drive",
  driveNoticeHtml: `<p>MotilityJ will ask Google for permission to <b>see, create and change only the files that MotilityJ creates or that you choose</b> in your Google Drive (<code>drive.file</code>). It cannot read your other files.</p>
  <p>It is used for backups, phone captures, synchronising experiments between your computers and sharing experiments with the people you choose. Your browser talks to Google directly: there is no MotilityJ server.</p>`,
  driveNoticeContinue: "Continue to Google", driveNoticeCancelled: "Google Drive was not connected.",
  aboutTitle: "About MotilityJ",
  aboutHtml: `<p><b>MotilityJ</b> is a free, open-source research tool that classifies bacterial motility in photos of Petri dishes (complete / incomplete migration) and measures the growth area. It runs in your browser; your images stay on your device unless you connect your own Google Drive to back up, synchronise or share experiments.</p>`,

  // help
  help_sync_title: "Sync between computers (Google Drive)",
  help_sync_html: `<p>When you connect Google Drive, <b>all your experiments are synchronised automatically</b> between your computers and browsers: there is nothing to press. On another computer, connect the same Google account and your experiments appear there. To synchronise only some experiments, turn off <b>Synchronise all experiments</b> in the <b>☁ Sync</b> button of the experiments page and use <b>☁ Sync</b> on each experiment.</p>
  <ul>
    <li>Each experiment has a folder in <code>MotilityJ/Experiments</code> of your Drive with <code>experiment.json</code> (metadata, series), one small record per image (results, metadata, notes) and each image and thumbnail once. Editing a result uploads only that image's record.</li>
    <li>Synchronisation runs when you connect, a few seconds after each change, when the connection comes back and every few minutes. Offline changes wait in this browser and are sent later; the status of each experiment shows <i>Synced</i>, <i>Pending</i>, <i>Conflict</i> or <i>Error</i> and the last synchronisation time.</li>
    <li><b>Edits on this computer win</b>: if an image (or the experiment's details) was edited here and also on another computer since the last synchronisation, the version edited here is uploaded and replaces the other, with no message. Anything not edited here simply takes the latest version from Drive. The replaced versions (up to the last 5 of each image) are kept in the sync dialog in case you need one back. A change always wins over a deletion made elsewhere.</li>
    <li>Deleting a synchronised experiment removes it from your other computers too; the files stay in Drive. <b>Stop synchronising</b> only stops this device, and <b>Delete all data</b> in Settings only empties this browser.</li>
    <li>If you move the folder of an experiment to the Google Drive trash, nothing is deleted in MotilityJ: the experiment shows an error until you restore the folder or stop synchronising it.</li>
    <li>Google gives browser apps sessions of about an hour. MotilityJ renews them by itself: near the end of the hour (and when you open the app again) your next click asks Google for a new one for the same account, without the consent screen (Google's window may flash). If that fails, press the Drive button to reconnect; pending changes wait meanwhile.</li>
  </ul>`,
  help_sharing_title: "Share experiments with other people",
  help_sharing_html: `<p>A synchronised experiment can be shared from its <b>☁ Sync</b> dialog: type the e-mail address of a colleague and choose <b>Can view</b> or <b>Can edit</b>. Google gives that person access to the experiment's folder and sends them an e-mail; also send them the <b>link</b> shown in the dialog.</p>
  <ul>
    <li>When the recipient connects Google Drive in MotilityJ, a notice says that an experiment was shared with them, with <b>Add to my experiments</b>. If Google asks for it, they choose the experiment in the Google window: <b>one file</b> named after the experiment (“….motilityj”), which holds the whole experiment. The link of the e-mail does the same. It then appears in their experiments and stays synchronised.</li>
    <li>People who can edit send their changes back to everyone. People who can view see a <b>Read-only</b> badge: their changes stay on their device and are replaced by the owner's.</li>
    <li>If the owner adds images later, the recipient may be asked to choose the new files once more.</li>
    <li>Remove someone's access from the same dialog (or from Google Drive's own sharing settings).</li>
  </ul>`,
};
