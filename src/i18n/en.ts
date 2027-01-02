// The English source catalog: every message of the converted areas, by key. English is also the fallback for a
// key a language hasn't translated yet. Messages use ICU-lite (./icu.ts): {name}, plural, select, <b>tags</b>.
//
// The build inlines each message where it's used (scripts/i18n-plugin.ts): `t("file.new")` becomes
// `t(12,"New diagram")` in whatever chunk calls it, so English costs nothing extra at startup and this file is
// never loaded as a whole. Other languages are compiled from src/i18n/locales/<code>.json into lazy chunks.
//
// Adding or changing a message: docs/I18N.md. Keep the vocabulary of docs/UX-PRINCIPLES.md. Changing the English of
// a translated key marks it stale everywhere (`pnpm i18n:check`); until it's translated again, the old translation
// stays.

const en = {
  "cacheChecks.stampedeName": "A hot item could flood the origin",
  "cacheChecks.stampedeAbout":
    "Checks hot-item demand and a Cold cache probe at configured rates. Offers a replay-proven cache policy.",
  "cacheChecks.coldName": "The origin cannot carry a cold cache",
  "cacheChecks.coldAbout":
    "Checks origin capacity and recovery within 10 s of a purge. At most three caches are probed.",
  "cacheChecks.ttlName": "Items expire before they are reused",
  "cacheChecks.ttlAbout":
    "Checks rules below 20% expected hits where most requests are for rarely reused items. A longer lifetime needs a 30 s replay.",
  "cacheChecks.methodName": "These requests are never stored",
  "cacheChecks.methodAbout":
    "Checks rules matching only methods other than GET and HEAD. Those requests always reach the origin.",
  "cacheChecks.stampedeTitle": "A hot item's expiry would flood {origin}.",
  "cacheChecks.stampedeMessage":
    "{rule}'s most popular item gets {rate}/s. Each time it expires, about {herd} requests reach {origin} before the first reply.",
  "cacheChecks.coldTitle": "{origin} can't carry {node}'s traffic when the cache is cold.",
  "cacheChecks.coldMessage":
    "After a purge or deploy, {origin} gets {cold}/s, {ratio}× its capacity, until the cache refills. The probe did not recover within 10 s.",
  "cacheChecks.ttlTitle": "Most {rule} items are reused less often than every {seconds} s.",
  "cacheChecks.ttlMessage": "So {hit}% hit. If they can be up to {longer} s old, {better}% would.",
  "cacheChecks.methodTitle": "{rule} matches {method} requests, which are never stored.",
  "cacheChecks.methodMessage": "They always reach {origin}.",
  "cacheChecks.probe": "Cold cache probe: hard purge at 5 s, replay to 20 s at configured rates.",
  "cacheChecks.why":
    "Cache benefits depend on item reuse. Probes use configured traffic, not saved story peaks; replay budgets can leave caches unchecked.",
  "cacheChecks.coalesce": "One fetch per item",
  "cacheChecks.stale": "Serve stale while refreshing",
  "cacheChecks.keep": "Keep for {seconds} s",
  "cacheChecks.deleteRule": "Delete this cache rule",
  "cacheChecks.replicas": "Add replicas ({count})",
  "cacheChecks.notChecked": "{count} caches not checked by the Cold cache probe",
  "selection.extend": "Extend selection…",
  "selection.remove": "Remove from selection…",
  "selection.area": "Inside this area…",
  "selection.searchSelected": "Search selected items",
  "selection.above": "Above",
  "selection.below": "Below",
  "selection.added": "{name} added. {selection}.",
  "selection.removed": "{name} removed. {selection}.",
  "selection.unavailable": "That item is no longer available.",
  "selection.from": "From node",
  "selection.to": "To node",
  "selection.wholly": "Wholly inside",
  "selection.add": "Add to selection",
  "selection.preview": "Preview",
  "selection.fallback": "Use the Select menu when your OS or screen reader takes these keys.",
  "selection.extendKeys": "Extend selection",

  "menu.selectionActions": "Selection actions",
  "menu.selectionAddBoundary": "Add to boundary…",
  "menu.selectionRemoveBoundary": "Remove from boundary",
  "menu.selectionSearchBoundaries": "Search boundaries",
  "menu.selectionAddedBoundary": "Added {count, plural, one {# node} other {# nodes}} to {name}. {selection}.",
  "menu.selectionRemovedBoundary":
    "Removed {count, plural, one {# node} other {# nodes}} from boundaries. {selection}.",
  "tutorials.handoff.nextLesson": "Next lesson",
  "tutorials.handoff.time": "Time",
  "tutorials.handoff.minutes": "{count} min",
  "tutorials.handoff.doubleClick": "Double-click",
  "tutorials.handoff.drag": "Drag",
  "tutorials.handoff.rightClick": "Right-click",
  "tutorials.handoff.type": "Type",
  "tutorials.handoff.choose": "Choose",
  "tutorials.handoff.click": "Click",
  "tutorials.handoff.hover": "Hover",
  "tutorials.handoff.pan": "Pan",
  "tutorials.handoff.observe": "Observe",
  "tutorials.handoff.notSet": "Not set",
  "tutorials.handoff.on": "On",
  "tutorials.handoff.off": "Off",
  "tutorials.handoff.becomes": "becomes",
  "tutorials.commandPalette.finishV2":
    "You added a topic, found it and used a Properties command; its description records the result. Commands depend on selection and mode: which would be available on an edge?",
  "tutorials.annotate.zoneGoalV2":
    "{annotate} → {tool}. Name the region, then press {escape}. A zone is visual only: its nodes do not become members.",
  "tutorials.annotate.noteGoalV2":
    "{annotate} → {tool}. Explain one assumption, then press {escape}. A Note keeps that context in a visible card.",
  "tutorials.annotate.titleGoalV2":
    "{annotate} → {tool}. Write a short title for the system, then press {escape}. Text labels the diagram without a card.",
  "tutorials.annotate.finishV2":
    "You added a title, an assumption and a visual region; their words explain the diagram without changing traffic. A zone does not own nodes: when would you need a boundary instead?",
  "tutorials.propertySheet.descriptionGoalV2":
    "In Description, explain the responsibility: Payments authorizes charges and records their outcome. Use your own words if you prefer.",
  "tutorials.propertySheet.openGoalV2":
    "Open Properties by double-clicking the API. Label is its name in Edit; Live puts vitals before the Edit properties disclosure.",
  "tutorials.propertySheet.finishV2":
    "You named the service and documented its responsibility; Properties and the card showed that context. A description explains intent, not measured behavior.",
  "tutorials.dotsAndSides.sideGoalV2":
    "Connect the app to the top dot of {destination}. Choosing a side can untangle a crowded diagram; it changes the route, not the relationship.",
  "tutorials.dotsAndSides.finishV2":
    "You chose a connection side and reconnected the same named Request; its label, relationship and side setting survived. Routing clarifies the drawing, not the destination service’s behavior.",
  "tutorials.quickAdd.growDbDoneV2": "Your own search found a database and added it after the API, connected.",
  "tutorials.quickAdd.finishV2":
    "You placed a browser, grew an API and searched for its database; the connections show the resulting flow. Inferred defaults are a starting point: which relationship would you review?",
  "tutorials.mobileApi.finishV2":
    "You placed an app and API, connected and named them; Live showed requests reaching the API. This is an illustrative model: what would you add to explain where its data lives?",
  "tutorials.mobileApi.addApiDoneV2": "The app and API are separate nodes. The next action will connect them.",
  "tutorials.mobileApi.addApiHintV2":
    "Click empty canvas to clear the app selection. Add → search Service → choose it. Adding with one node selected would connect automatically.",
  "tutorials.mobileApi.addApiGoalV2":
    "Clear the selection, then add Service from Add. Place it independently so you can connect it yourself next.",
  "tutorials.commandPalette.summaryV2":
    "Find a stencil, a node and a command with Ctrl+K. One search helps you discover actions in context. Prerequisite: select a node; about three minutes.",
  "tutorials.annotate.summaryV2":
    "Add a title, an assumption and a visual region. Annotations explain intent without creating traffic or membership. Prerequisite: use Add; about three minutes.",
  "tutorials.propertySheet.summaryV2":
    "Document a service’s responsibility and inspect its card. Names and context make the diagram useful to a reader. Prerequisite: select a node; about three minutes.",
  "tutorials.dotsAndSides.summaryV2":
    "Choose a connection side and reconnect the same named Request. Clear routes make crowded diagrams easier to read. Prerequisite: add nodes; about three minutes.",
  "tutorials.quickAdd.summaryV2":
    "Place a browser and grow its API and database. Quick-add keeps a drawing connected while you name it. Prerequisite: select a node; about two minutes.",
  "tutorials.mobileApi.summaryV2":
    "Build an app-to-API flow and see its requests arrive. A small connected model makes the system easy to explain. No prerequisites; about three minutes.",
  "tutorials.commandPalette.addTipV2": "Ctrl+K → {query} → {command}.",
  "tutorials.commandPalette.addGoalV2":
    "Open Ctrl+K, search {query} and choose {command}. The new topic stays selected; the palette also finds existing nodes.",
  "tutorials.importAndReview.reportTip": "Search {report} in Ctrl+K.",
  "tutorials.commandPalette.actionTip": "Search {command} in Ctrl+K.",
  "tutorials.dotsAndSides.reconnectGoalV2":
    "Select the connection and move its target end to {destination}. Keep its name {name}, Request relationship and source side; do not draw a second connection.",
  "tutorials.dotsAndSides.reconnectHint":
    "Keyboard: select the edge, open its context menu with Shift+F10, then Reconnect → To and search for {destination}. Route → To side sets a side without dragging.",
  "tutorials.dotsAndSides.edgeName": "Bookings query",
  "tutorials.dotsAndSides.describeDone": "The connection has a name worth preserving.",
  "tutorials.dotsAndSides.describeGoal":
    "Open the connection Label and name it {name}. This meaning should survive a reconnect.",
  "tutorials.dotsAndSides.describeTitle": "Name the connection",
  "tutorials.annotate.zoneHint":
    "A boundary owns members and moves them together; a zone does neither. Optional: Annotate → Shape adds an outline; its Properties choose shape and colour.",
  "tutorials.annotate.zoneText": "Status publishing region",
  "tutorials.propertySheet.readDone":
    "The documented service has an inspectable Live card. No traffic measurement was required here.",
  "tutorials.propertySheet.readGoal":
    "Go Live and inspect Payments. Its readout is separate from Edit properties; compare the card with the responsibility you wrote.",
  "tutorials.propertySheet.readTitle": "View the documented card",
  "tutorials.commandPalette.description": "Carries status updates to readers.",
  "tutorials.commandPalette.actionDone":
    "The topic now has a description explaining its purpose. Available commands depend on your selection and mode.",
  "tutorials.commandPalette.actionGoal":
    "With the topic selected, use Ctrl+K to find {command}. In Description write: {description}",
  "tutorials.commandPalette.actionTitle": "Find an action for the selection",
  "tutorials.importAndReview.finish":
    "You imported Compose, reviewed its report and corrected a worker; the document kept its connection and source report. Inference is not infrastructure discovery: what would you verify against the real system?",
  "tutorials.importAndReview.confirmDone": "You acknowledged the privacy and provenance limits of this import.",
  "tutorials.importAndReview.confirmGoal":
    "Read that nothing was uploaded. Close the report, then Done. This disposable practice is not an owned file or a discovery of deployed infrastructure.",
  "tutorials.importAndReview.confirmTitle": "Keep the inference in context",
  "tutorials.importAndReview.privacyDone": "The source report survived your edits. Reading happened on this device.",
  "tutorials.importAndReview.privacyGoal":
    "Reopen {report}. After correcting {name}, check the public practice source and read the privacy footer.",
  "tutorials.importAndReview.privacyTitle": "Inspect provenance and privacy",
  "tutorials.importAndReview.correctDone":
    "The worker is a named Python service and its imported Redis connection remains.",
  "tutorials.importAndReview.correctHint":
    "F2 opens Label. The Stencil picker has its own search. This fixture's image name does not reveal the runtime; choose Python for our invented scenario.",
  "tutorials.importAndReview.correctGoal":
    "Select worker. In Properties change its Stencil to {stencil}, then name it {name}. Keep its Redis connection.",
  "tutorials.importAndReview.correctTitle": "Correct the ambiguous worker",
  "tutorials.importAndReview.readDone": "You acknowledged the report. Its guesses still need your judgment.",
  "tutorials.importAndReview.readGoal":
    "Read Guesses, connections found in settings and items not drawn or not read. Close the report, then Done to acknowledge reading; this does not certify the guesses.",
  "tutorials.importAndReview.readTitle": "Review the guesses",
  "tutorials.importAndReview.reportDone": "The report shows the source file and what the importer inferred.",
  "tutorials.importAndReview.reportGoal":
    "Use Ctrl+K to find {report}, or Details on the import toast. The report belongs to this imported practice.",
  "tutorials.importAndReview.reportTitle": "Open the import report",
  "tutorials.importAndReview.importDone":
    "The real Compose parser created the practice diagram without acquiring ownership.",
  "tutorials.importAndReview.importHint":
    "Ctrl+O opens the device file picker. Use tutorial-status-compose.yaml, not a file from your own infrastructure. Native diagrams, Mermaid, draw.io, Compose, AsyncAPI, Kubernetes, Terraform and traces are supported by Open.",
  "tutorials.importAndReview.importGoal":
    "Download the practice YAML, then File → Open it. It contains an invented API, worker and Redis. Import goes into this disposable practice, never Your diagrams.",
  "tutorials.importAndReview.importTitle": "Open the public practice file",
  "tutorials.importAndReview.workerName": "Status worker",
  "tutorials.importAndReview.download": "Download practice file",
  "tutorials.importAndReview.summary":
    "Import an invented Compose system and review its guesses before trusting the diagram. Source files describe a model, not discovered infrastructure. Prerequisite: Properties and naming; about four minutes, fully offline.",
  "tutorials.importAndReview.title": "Review what an import inferred",
  "tutorials.libraryReuse.finish":
    "You duplicated, reversed and restored a service, then explicitly kept a copy; Your diagrams showed that owned entry. Browser storage is not a backup: where would you keep a portable diagram file?",
  "tutorials.libraryReuse.keepDone": "The successful copy is listed in Your diagrams; the tutorial is still open.",
  "tutorials.libraryReuse.keepHint":
    "Practice never autosaves. Save a copy is the explicit exception in this lesson. Device or configured cloud file destinations are separate choices after you open your owned copy; no account is needed here.",
  "tutorials.libraryReuse.keepGoal":
    "Choose Save a copy here, then open Your diagrams from File and find Status page practice. This action deliberately keeps one copy in this browser.",
  "tutorials.libraryReuse.keepTitle": "Keep an explicit copy",
  "tutorials.libraryReuse.redoDone": "Redo restored the distinct, named copy.",
  "tutorials.libraryReuse.redoGoal": "Redo until the duplicate and its name {name} return beside the original.",
  "tutorials.libraryReuse.redoTitle": "Restore the copy",
  "tutorials.libraryReuse.undoDone": "Undo removed the copy and kept the original.",
  "tutorials.libraryReuse.undoGoal":
    "Undo until the duplicate disappears; its name may be a separate edit. Keep the original service.",
  "tutorials.libraryReuse.undoTitle": "Reverse the copy",
  "tutorials.libraryReuse.duplicateDone": "Two distinct nodes remain, and the copy has its own responsibility.",
  "tutorials.libraryReuse.duplicateHint":
    "On a Mac use Command+D. Duplicate keeps the original; the copy lands in free space. F2 opens its Label in Properties.",
  "tutorials.libraryReuse.duplicateGoal":
    "Select the new service, press Ctrl+D, then F2 and name the copy {name}. Keep both services.",
  "tutorials.libraryReuse.duplicateTitle": "Copy and name it",
  "tutorials.libraryReuse.addDone": "A new service is available to copy.",
  "tutorials.libraryReuse.addHint":
    "Add searches Stencils. Ctrl+K can also add a Service; examples and stencils are different libraries.",
  "tutorials.libraryReuse.addGoal": "Find Service in Add and place one in this practice diagram.",
  "tutorials.libraryReuse.addTitle": "Add a reusable service",
  "tutorials.libraryReuse.galleryDone":
    "The gallery displayed a matching public example. Your practice diagram stayed here.",
  "tutorials.libraryReuse.galleryHint":
    "Open the diagram picker, then Browse examples. Use the Shows list and Escape to return without opening a result.",
  "tutorials.libraryReuse.galleryGoal":
    "Browse Examples, filter Shows to Partitions and find the order pipeline, then cancel. Previewing an example does not replace this practice.",
  "tutorials.libraryReuse.galleryTitle": "Find a public starting point",
  "tutorials.libraryReuse.copyName": "Status notifier",
  "tutorials.libraryReuse.renderer": "Page renderer",
  "tutorials.libraryReuse.status": "Status API",
  "tutorials.libraryReuse.diagramTitle": "Status page practice",
  "tutorials.libraryReuse.summary":
    "Turn temporary practice into a copy you own in this browser. Examples are starting points; saving is a deliberate choice. Prerequisite: add and name a node; about four minutes.",
  "tutorials.libraryReuse.title": "Keep and reuse a diagram",
  "tutorials.workbenchTour.finish":
    "You found tools, read service vitals and changed camera modes; the readout and View menu showed the results. These are model readings: which real measurements would you compare them with?",
  "tutorials.workbenchTour.customDone": "Your camera action returned the view to Custom.",
  "tutorials.workbenchTour.customGoal":
    "Pan the canvas deliberately to return to Custom. Keyboard: Shift+0 sets 100% zoom and takes control.",
  "tutorials.workbenchTour.customTitle": "Take the view back",
  "tutorials.workbenchTour.followDone": "Following owns the automatic view until you take it back.",
  "tutorials.workbenchTour.followGoal":
    "Choose Following in the View menu. This gives the camera permission to follow activity.",
  "tutorials.workbenchTour.followTitle": "Follow the work",
  "tutorials.workbenchTour.focusDone": "Focus gives active work more room without deleting quiet nodes.",
  "tutorials.workbenchTour.focusGoal": "Choose Focus in the View menu. Compare the active path with the whole map.",
  "tutorials.workbenchTour.focusTitle": "Focus on activity",
  "tutorials.workbenchTour.overviewDone": "Overview fits the whole diagram, including the distant worker.",
  "tutorials.workbenchTour.overviewGoal":
    "Choose Overview in the View menu. Find the distant worker inside its boundary; zoom changes detail, not the model.",
  "tutorials.workbenchTour.overviewTitle": "See the whole diagram",
  "tutorials.workbenchTour.readDone": "The service processed traffic and its readout showed the model's vitals.",
  "tutorials.workbenchTour.readHint":
    "Hover the service, or focus it and press Enter for its readout. Edit properties is a separate disclosure below its vitals.",
  "tutorials.workbenchTour.readGoal":
    "Go Live, then inspect Bookings API while it serves a request. Live keeps your current view until you ask to move it.",
  "tutorials.workbenchTour.readTitle": "Read Live vitals",
  "tutorials.workbenchTour.toolsDone": "You found a matching stencil and closed the flyout without adding it.",
  "tutorials.workbenchTour.toolsHint":
    "Add searches the Stencils library. Escape closes its flyout; choosing a result would edit the diagram.",
  "tutorials.workbenchTour.toolsGoal":
    "Open Add, search for Service, then press Escape twice: first clear the search, then close Add. Keep the four practice nodes.",
  "tutorials.workbenchTour.toolsTitle": "Find without adding",
  "tutorials.workbenchTour.propertiesDone": "Properties follows your selection. It does not create a second panel.",
  "tutorials.workbenchTour.propertiesHint":
    "Selecting the service opens its Properties dock. Keyboard: reach the service with Tab; Properties follows the selection. Checks and AI are other dock tabs.",
  "tutorials.workbenchTour.propertiesGoal":
    "Select Bookings API and open Properties. The dock describes the selection; Checks and AI share this space.",
  "tutorials.workbenchTour.propertiesTitle": "Read the selected service",
  "tutorials.workbenchTour.background": "Background jobs",
  "tutorials.workbenchTour.worker": "Background worker",
  "tutorials.workbenchTour.db": "Bookings DB",
  "tutorials.workbenchTour.api": "Bookings API",
  "tutorials.workbenchTour.client": "Client",
  "tutorials.workbenchTour.summary":
    "Find tools, read a service and take control of the view. Knowing where context lives keeps drawing simple. No prerequisites; about three minutes.",
  "tutorials.workbenchTour.title": "Find your way around",
  "toast.undoUnavailable": "Undo unavailable: the diagram changed.",
  // Short rail copy: two lines at 10.5px minimum. Full names stay in tooltips and accessible labels.
  "rail.select": "Select",
  "rail.add": "Add",
  "rail.annotate": "Annotate",
  "rail.checks": "Checks",
  // The list of review comments people wrote on this diagram.
  "workbench.comments": "Comments",
  "rail.stencils": "Stencils",
  "rail.tutorials": "Tutorials",
  "rail.shortcuts": "Shortcuts",
  "rail.ai": "AI",
  "rail.diagram": "Diagram",
  "workbench.thisRun": "This run",
  "workbench.wholeRun": "Whole run",
  "workbench.runWindow": "0\u2013{end, number} s of {total, number} s",
  "workbench.runChartAlt": "{name}: {rateLabel} {rate}; {queueLabel} {queue}; {window}",
  "workbench.expectations": "Expectations {passed, number} of {total, number}",
  "examples.runHistory": "Run history",

  "workbench.liveEditGoal": "In {live}, open {properties} before changing settings. {goal}",
  "workbench.editProperties": "Edit properties",
  "workbench.nodeDetails": "{name} details",
  "workbench.noteAt": "Note at {time}",
  "tutorials.loadFailed": "Couldn’t load the practice diagram. Try again.",
  "tutorials.runtime.title": "Practice with a saved simulation",
  "tutorials.runtime.summary": "Try a saved simulation on a practice copy of an example.",
  "tutorials.runtime.runningTitle": "Go live",
  "tutorials.runtime.runningGoal": "Watch the saved simulation start in Live.",
  "tutorials.runtime.finish": "The example stays unchanged while you practice.",
  "tutorials.runtime.nextTitle": "Try the next practice diagram",
  "tutorials.startCard": "New here? Take the 3-minute tutorial",
  "tutorials.shortcuts": "Learn with tutorials",
  "tutorials.command": "Tutorial: {title}",
  "tutorials.saveCopy": "Save a copy to Your diagrams",
  "tutorials.saved": "Saved a copy to Your diagrams",
  "tutorials.openCopy": "Open",
  "tutorials.saveFailed": "Couldn’t save a copy. Free some browser storage and try again.",
  "route.defaultEmptied": "Default would then have nowhere to send and become Reject 404.",
  "route.editOvertaken": "The diagram has changed since, so that edit wasn't made. Try it again.",
  "route.shapedLinesReset":
    "{count, plural, one {# shaped line went back to automatic} other {# shaped lines went back to automatic}}",
  "workspaceInspector.replicaSummary": "{replicas, plural, one {# replica} other {# replicas}} × {slots} slots",
  "workspaceInspector.rateSummary": "{rate} msg/s",
  "workspaceInspector.valueSummary": "{label}: {value}",
  "workspaceInspector.requestSummary": "{wait} · {timeout} · {retry}",
  "workspaceInspector.timeoutSummary": "{duration} ms timeout",
  "workspaceInspector.sidesSummary": "{from} → {to}",
  "workspaceInspector.advancedSummary": "{from} → {to} · {duration} ms travel",
  "workspaceInspector.retrySummary": "{backoff} ms backoff · {growth}",
  "workspaceInspector.breakerSummary": "{percent}% failures · {duration} ms open",
  "workspaceInspector.poolSummary": "Pool: {pool} · Reply handling: {duration} ms",
  "workspaceInspector.rangeSummary": "{min}–{max} replicas",
  "workspaceInspector.resourcesSummary": "CPU request: {cpu} m · Memory request: {memory} MiB",
  "workspaceInspector.capacityAssumption": "Configured capacity before partitions and quotas.",
  "workspaceInspector.serviceTime": "Service time",
  "workspaceInspector.slots": "Slots",
  "workspaceInspector.capacity": "Capacity",
  "workspaceInspector.receives": "Receives",
  "workspaceInspector.formula":
    "({replicas, plural, one {# replica} other {# replicas}} × {slots} slots ÷ {seconds} s)",
  "workspaceInspector.calls": "Calls <target>{name}</target>",
  "workspaceInspector.publishes": "Publishes to <target>{name}</target>",
  "workspaceInspector.consumes": "Consumes <target>{name}</target>",
  "workspaceInspector.throughputSummary": "{name} handles ~{capacity} and receives {offered}.",
  "workspaceInspector.initialCapacity": "Initial capacity",
  "workspaceInspector.maximumCapacity": "Maximum capacity",
  "examples.messageTypes": "Message types",
  "messageTypes.messages": "Messages",
  "messageTypes.search": "Search message types",
  "messageTypes.searchCarried": "Search carried message types",
  "messageTypes.searchOnlyPass": "Search Only pass message types",
  "messageTypes.searchResults": "{count, plural, one {# matching type} other {# matching types}}",
  "messageTypes.passAll": "Pass all message types",
  "messageTypes.carries": "Carries",
  "messageTypes.onlyPass": "Only pass",
  "messageTypes.sendAs": "Send as",
  "messageTypes.sends": "Sends",
  "messageTypes.addType": "Add a type…",
  "messageTypes.add": "Add",
  "messageTypes.remove": "Remove",
  "messageTypes.noUpstream": "No message types reach this link yet.",
  "messageTypes.notSent": "Nothing upstream sends this type yet.",
  "messageTypes.noMessages": "No messages pass with these settings.",
  "messageTypes.filterHint": "Pass only selected message types. Select none to pass all.",
  "messageTypes.renameHint": "Change the message type as it leaves this link.",
  "messageTypes.anyType": "Any message type",
  "messageTypes.emitsHint":
    "Choose what this processor sends for each incoming message type. Other types keep their names.",
  "messageTypes.whenReceives": "When it receives",
  "messageTypes.thenSends": "It sends",
  "messageTypes.removeRule": "Remove this message type rule",
  "messageTypes.addRule": "Add a rule",
  "messageTypes.incomplete": "This diagram has too many message paths to list completely.",
  "messageTypes.timelineIncomplete": "Review message paths before and after timeline forwarding edits manually.",
  "messageTypes.hover": "Message types: {types}",
  "messageLoop.name": "Messages loop back",
  "workspaceChecks.incompleteTitle": "Some message paths need review",
  "workspaceChecks.targetIncomplete":
    "Some findings are not listed or could not be checked. Review All checks for details.",
  "workspaceChecks.incompleteTimeline": "Timeline forwarding edits cannot be analyzed completely.",
  "workspaceChecks.reviewBudget": "Check a smaller diagram to enumerate every message path.",
  "messageLoop.about":
    "Finds message types forwarded around a processor cycle. Retries and broker redelivery do not count.",
  "messageLoop.message": "{type} messages loop back to {node}: each one is sent again.",
  "messageLoop.why":
    "Forwarding a callback into the send path can multiply traffic and exhaust processing threads. Filter the returning type out of the send path.",
  "messageLoop.filter": "Only pass {types}",
  "messageLoop.rename": "Send as {type}",
  "messageLoop.manual":
    "No single filter or rename was verified to preserve the other message paths. Choose where the callback should stop, then check again.",
  "examples.vendorStencils": "Vendor stencils",
  "viewerForge.title": "Live Diagram",
  "viewerForge.chooseFile": "Choose a diagram file",
  "viewerForge.dropHere": "or drop it here",
  "viewerForge.fileHint": "Saved from Live Diagrams (File ▸ Save diagram file)",
  "viewerForge.chooseToContinue": "Choose a diagram file to continue",
  "viewerForge.insert": "Insert",
  "viewerForge.update": "Update",
  "viewerForge.inserting": "Inserting…",
  "viewerForge.updating": "Updating…",
  "viewerForge.change": "Change",
  "viewerForge.replaceFile": "Replace file",
  "viewerForge.selectedFile": "Selected diagram file: {filename}",
  "viewerForge.preview": "Preview of {title}",
  "viewerForge.options": "Options",
  "viewerForge.whenPlay": "When readers press Play",
  "viewerForge.savedSimulation": "Saved simulation",
  "viewerForge.noSimulations": "This file has no saved simulations. Save one in Live Diagrams to use it here.",
  "viewerForge.missingSimulationLabel": "Missing simulation",
  "viewerForge.size": "Size",
  "viewerForge.autoSize": "Auto",
  "viewerForge.autoSizeSummary": "Auto size",
  "viewerForge.small": "Small",
  "viewerForge.medium": "Medium",
  "viewerForge.large": "Large",
  "viewerForge.customHeight": "Custom ({height} px)",
  "viewerForge.autoHint": "Auto fits the page width",
  "viewerForge.summary": "{play} · {size}",
  "viewerForge.invalidFile":
    "This file is not a valid Live Diagrams file. Save a diagram using File ▸ Save diagram file and choose it again.",
  "viewerForge.attachmentMissing": "The diagram attachment is no longer on this page. Ask a page editor to restore it.",
  "viewerForge.play": "Play diagram",
  "viewerForge.loading": "Loading the page attachment…",
  "viewerForge.waitForFile": "Wait for the current file to finish loading or saving, then choose your file again.",
  "viewerForge.configure": "Edit this macro to choose a .diagram.json attachment on this page.",
  "viewerForge.pageRequired": "Publish this page first, then insert Live Diagram and choose an attachment.",
  "viewerForge.downloadError":
    "The attachment could not be downloaded ({status}). You may not have permission, or it may have been removed. Ask a page editor to check the attachment and app access.",
  "viewerForge.bridgeError":
    "Confluence could not complete the request. Try again, or ask your admin to check app access. The attachment download must be verified on your dev site.",
  "viewerForge.invalid":
    "This attachment is not a supported Live Diagrams file. Ask a page editor to upload a valid Diagram file or your admin to update the app.",
  "viewerForge.tooLarge": "Choose a Diagram file no larger than 8 MB.",
  "viewerForge.missingSimulation":
    "The selected simulation is no longer in this attachment. Edit the macro to choose another simulation or Free play.",
  "viewerForge.file": "Diagram file (.diagram.json)",
  "viewerForge.uploadError":
    "Confluence could not save the attachment ({status}). Check that you can edit this page and add attachments.",
  "viewerForge.simulation": "Simulation",
  "viewerForge.freePlay": "Free play",
  "viewerForge.maximise": "Maximise diagram",
  "viewerForge.close": "Close diagram",
  "viewerForge.modalError": "Confluence could not maximise the diagram. Try again.",
  "viewerForge.theme": "Theme",
  "viewerForge.autoTheme": "Follow Confluence",
  "viewerForge.light": "Light",
  "viewerForge.dark": "Dark",
  "viewerForge.cancel": "Cancel",
  "viewerForge.saveError": "Confluence could not save the macro settings. Try again.",
  "viewerForge.partialSaveError":
    "The attachment was saved, but Confluence could not save the macro settings. Try again. Cancel keeps the uploaded version; restore the previous version in this page's attachment history if needed.",
  "viewerForge.invalidFilename": "Choose a diagram file (.json) saved from Live Diagrams.",
  "node.openDocumentation": "Open documentation",
  "latency.heading": "Async latency",
  "latency.p50": "p50 {duration}",
  "latency.p95": "p95 {duration}",
  "latency.p99": "p99 {duration}",
  "latency.sampling": "from {count, plural, one {# sampled message} other {# sampled messages}} · since restart",
  "latency.typesLimited": "Recording limit reached: additional message types are included in the aggregate only.",
  "latency.breakdown": "Waiting {wait} · work {work} · travel {travel}",
  "latency.scope":
    "Successful async arrivals at this node. Approximate percentiles exclude travel; travel is animation. Shares use the same sampled paths.",
  "examples.latency": "Latency percentiles",
  "examples.latencySummary": "A Billing backlog turns 0.3 s into 4 s",
  "liveSession.editInputs": "Edit Inputs & capacity",
  "liveSession.incomingTraffic": "Incoming traffic",
  "liveSession.deadLetterWait": "Nothing has dead-lettered yet: the next message that does will be traced.",
  "liveSession.lookAhead": "30 s",
  "liveSession.workBudget": "Too much traffic for this sampling; restart with more messages per dot.",
  "liveSession.noFinishedMessage": "No message has finished its journey yet. Try again in a moment.",
  "liveSession.recordedFor": "Recorded for {duration} of simulated time: {summary}.",
  "liveSession.longReplay": "This slow motion runs {duration}: → skips to the next hop.",
  "liveSession.restarted": "The diagram changed, so the simulation restarted.",
  "liveSession.restartedReader":
    "The diagram changed, so the simulation restarted. Only the first reader of a topic or queue can be added without a restart.",
  "liveSession.restartedShared":
    "The diagram changed, so the simulation restarted. In a shared run, a new component means a restart.",
  "liveSession.wentBack": "The run is back where it was just before the addition.",
  "liveSession.addedDeadLetter":
    "Added a dead-letter queue: messages that run out of deliveries go there (undo with Ctrl+Z).",
  "liveSession.askedChanged":
    "Not done: the diagram, the simulation or its inputs changed, or Live closed, while this was downloading. Ask again if you still want it.",
  "liveSession.savedRates": "Saved rates and sizes to the diagram (undo with Ctrl+Z).",
  "liveSession.addedConsumer": "Added a consumer of {name}.",
  "liveSession.appliedFix": "Applied the fix: {name}.",
  "liveSession.appliedLiveFix": "Applied the fix: {name} (undo with Ctrl+Z).",
  "liveSession.addedEntry": "Added an entry point into {name}. Set its rate in msg/s.",
  "liveSession.savedChanges": "Saved the live changes to the diagram (undo with Ctrl+Z).",
  "liveSession.savedSimulation": "Saved “{name}” to this diagram.",
  "liveSession.clearHighlight": "Clear highlight",
  "liveSession.waitingSlowMotion": "Waiting for the next message: slow motion starts when it comes…",
  "liveSession.waitingSlowMotionAt": "Waiting for the next message at {name}: slow motion starts when it comes…",
  "inspector.resizePreview": "Resizable inspector: longer route paths",
  "inspector.flow": "Flow",
  "inspector.dependency": "Dependency",
  "inspector.rate": "Rate",
  "inspector.messagesPerSecondWhileTrafficIsOn": "Messages per second while traffic is on",
  "inspector.messageType": "Message type",
  "inspector.derivedFromLabel": "derived from label",
  "inspector.typeEmittedByThisSource": "Type emitted by this source",
  "inspector.latency": "Latency",
  "inspector.default": "default",
  "inspector.processingTimePerMessage": "Processing time per message",
  "inspector.concurrency": "Concurrency",
  "inspector.messagesProcessedInParallelPerReplica": "Messages processed in parallel per replica",
  "inspector.replicas": "Replicas",
  "inspector.latencyJitter": "Latency jitter",
  "inspector.randomSpreadOnLatency0220": "Random spread on latency (0.2 = ±20%)",
  "inspector.failureRate": "Failure rate",
  "inspector.probabilityAMessageFailsProcessing": "Probability a message fails processing",
  "inspector.unlimitedDeliveries": "Unlimited until a dead-letter route",
  // How often a failed message is delivered: a Lambda function reads it again until the stream deletes it.
  "inspector.deliveriesUntilExpiry": "Unlimited: Lambda retries until it expires",
  "inspector.afterLastDelivery": "After the last delivery",
  "inspector.afterLastDeliveryHint": "What the broker does with a message its consumers failed on every delivery.",
  "inspector.vendorDefault": "Default: {mode}",
  "inspector.deadLetterRoute": "Dead-letter route, or drop",
  "inspector.deadLetterBuiltIn": "Built-in dead-letter queue",
  "inspector.deadLetterRedrive": "Redeliver until a dead-letter route",
  "inspector.deadLetterSkip": "Retry in place, then skip",
  "inspector.hotKeyShare": "Messages with the hot key",
  // {unit} is "shards" for an AWS Kinesis stream; every other log has partitions.
  "inspector.hotKey": "Hot key",
  "inspector.hotKeyEven": "Spread evenly",
  "inspector.hotKeySummary": "One key gets {share}",
  "inspector.hotKeyHint":
    "Messages with the same key go to the same {unit, select, shards {shard} other {partition}}. One busy key, such as a big customer, can fill it.",
  "inspector.hotKeyNote":
    "With {partitions, number} {unit, select, shards {shards, shard} other {partitions, partition}} 1 gets about {share} of the messages: all of the key's, and its part of the others. In a real topic it may be another one.",
  "inspector.hotKeyAll":
    "With {partitions, number} {unit, select, shards {shards, shard} other {partitions, partition}} 1 gets every message. In a real topic it may be another one.",
  "inspector.hotKeyOnePartition":
    "There is one {unit, select, shards {shard} other {partition}}, so it gets every message, whatever the key.",
  // A database's limit on the queries it works on at the same time, all callers together.
  "inspector.queryLimit": "Queries at once",
  "inspector.queryLimitNone": "No limit",
  "inspector.queryLimitSummary": "At most {limit, number}",
  "inspector.queryLimitMost": "Most at the same time",
  "inspector.queryLimitHint":
    "All callers share this limit. When it's reached, the next queries wait here, first come, first served. It isn't the number of open connections.",
  // {rate} is queries a second, like "200/s".
  "inspector.queryLimitNote": "At {ms, number} ms a query, that's at most about {rate}.",
  "inspector.queryLimitDormant": "This saved limit doesn't count yet. Type it again to use it.",
  // {names}: other databases in the same diagram.
  "inspector.queryLimitOthers": "Setting a limit also turns on the one saved for {names}.",
  "inspector.redelivery": "Redelivery delay",
  "inspector.redeliveryHint":
    "How long a failed message stays hidden before the broker offers it again (a visibility timeout). On a log, the wait between attempts.",
  "inspector.maxDeliveries": "Max deliveries",
  "inspector.attemptsBeforeDeadLettering": "Attempts before dead-lettering",
  "inspector.partitions": "Partitions",
  "inspector.maxInFlightDeliveriesPerConsumerGroup": "Max in-flight deliveries per consumer group",
  "inspector.howManyConsumersInOneGroupCanWorkIn":
    "How many consumers in one group can work in parallel. It doesn't speed up publishing.",
  "inspector.emits": "Emits",
  "inspector.unchangedOrInOutOther": "unchanged, or In → Out, * → Other",
  "inspector.messageTypeSentDownstreamOneNameRenamesEverythingOrderplaced":
    "Message type sent downstream. One name renames everything; `OrderPlaced → PaymentRequested, * → Other` maps by incoming type (* = fallback).",
  "inspector.inspector": "Inspector",
  "inspector.showInspector": "Show inspector",
  "inspector.diagram": "Diagram",
  "inspector.node": "Node",
  "inspector.edge": "Edge",
  "inspector.boundary": "Boundary",
  "inspector.hideInspector": "Hide inspector",
  "inspector.stencil": "Stencil",
  "inspector.label": "Label",
  "inspector.subtitle": "Subtitle",
  "inspector.connection": "Connection",
  "inspector.eGReserveStock": "e.g. Reserve stock",
  "inspector.none": "None",
  "inspector.simulation": "Simulation",
  "inspector.messagesEndHereAsTheyArriveNothingHereChanges":
    "Messages end here as they arrive: nothing here changes the run.",
  "inspector.thisStencilIsDecorativeAndDoesnTTakePart":
    "This stencil is decorative and doesn't take part in the simulation.",
  "inspector.customProperties": "Custom properties",
  "inspector.changeStencil": "Change stencil",
  "inspector.searchStencils": "Search stencils",
  "inspector.reverseDirection": "Reverse direction",
  "inspector.eGOrderplaced": "e.g. OrderPlaced",
  "inspector.optionalEGKeyVaultSecretsUser": "Optional, e.g. Key Vault Secrets User",
  "inspector.relationship": "Relationship",
  "inspector.flowsCarryMessagesInLiveDependenciesAreDrawnDotted":
    "Flows carry messages in Live; dependencies are drawn dotted and carry none",
  "inspector.firewallRule": "Firewall rule",
  "inspector.denyBlocksWhatTheFirewallWouldSendHereBlocked":
    "Deny blocks what the firewall would send here. Blocked messages are on purpose: they never count as lost",
  "inspector.allow": "Allow",
  "inspector.trafficPasses": "Traffic passes",
  "inspector.deny": "Deny",
  "inspector.trafficIsBlockedAtTheFirewall": "Traffic is blocked at the firewall",
  "inspector.deadLetterPath": "Dead-letter path",
  "inspector.failedMessagesFromTheSourceBrokerGoHere": "Failed messages from the source broker go here",
  "inspector.deadLetterPathIsOnButOnlyABroker":
    "Dead-letter path is on, but only a broker's dead-letter route catches failed messages: this edge carries nothing in Live.",
  "inspector.deadLetterPathIsOnButOnlyABroker2":
    "Dead-letter path is on, but only a broker's dead-letter route catches failed messages, so it doesn't change the run.",
  "inspector.shareOfMessages": "Share of messages",
  "inspector.howManyOfTheMessagesLeavingThisNodeAlso":
    "How many of the messages leaving this node also take this edge. Each edge decides on its own, so two edges at 80% can both get a message.",
  "inspector.advanced": "Advanced",
  "inspector.fromSide": "From side",
  "inspector.toSide": "To side",
  "inspector.travelTime": "Travel time",
  "inspector.timeAMessageSpendsOnThisEdgeAt1x": "Time a message spends on this edge at 1x",
  "inspector.unchanged": "unchanged",
  "inspector.remove": "Remove",
  "inspector.apply": "Apply",
  "inspector.keepItAFlow": "Keep it a flow",
  "inspector.settings": "Settings",
  "inspector.settingsPasteIsTooLarge": "Settings paste is too large.",
  "inspector.couldNotImportSettings": "Could not import settings.",
  "inspector.settingsReadOverThisEdgeOnePerLineMarks": "Settings read over this edge, one per line; ! marks a secret",
  "inspector.oneKeyPerLineMarksASecretAKey":
    "One key per line; ! marks a secret (a Key Vault reference). Pasting appsettings.json works too.",
  "inspector.secretAKeyVaultReferenceClickForAPlain": "Secret (a Key Vault reference): click for a plain value",
  "inspector.plainValueClickToMarkSecret": "Plain value: click to mark secret",
  "inspector.colour": "Colour",
  "inspector.size": "Size",
  "inspector.width": "Width",
  "inspector.height": "Height",
  "inspector.borderRadius": "Border radius",
  "examples.roundedRegions": "Rounded zones and boundaries",
  "inspector.fitToContents": "Fit to contents",
  "inspector.convertToZone": "Convert to zone",
  "inspector.removeBoundary": "Remove boundary",
  "inspector.text": "Text",
  "inspector.zoneName": "Zone name",
  "inspector.writeSomething": "Write something",
  "inspector.shape": "Shape",
  "inspector.textSize": "Text size",
  "inspector.aZoneOnlyMarksAnAreaNodesDonT":
    "A zone only marks an area: nodes don't move with it. Convert it to a boundary to group nodes and move them together.",
  "inspector.annotationsDonTTakePartInTheSimulation": "Annotations don't take part in the simulation.",
  "inspector.convertToBoundary": "Convert to boundary",
  "inspector.alignLeft": "Align left",
  "inspector.alignCentres": "Align centres",
  "inspector.alignRight": "Align right",
  "inspector.alignTop": "Align top",
  "inspector.alignMiddles": "Align middles",
  "inspector.alignBottom": "Align bottom",
  "inspector.arrange": "Arrange",
  "inspector.distributeHorizontally": "Distribute horizontally",
  "inspector.distributeVertically": "Distribute vertically",
  "inspector.layOutJustTheseNodesByTheirConnectionsNothing":
    "Lay out just these nodes by their connections; nothing else moves",
  "inspector.tidyUp": "Tidy up",
  "inspector.addBoundary": "Add boundary",
  "inspector.delete": "Delete",
  "inspector.mixed": "Mixed",
  "inspector.title": "Title",
  "inspector.description": "Description",
  "inspector.whatDoesThisDiagramShow": "What does this diagram show?",
  "inspector.flowDirection": "Flow direction",
  "inspector.edgesPreferThisAxisWhenPickingSidesAutoLayout":
    "Edges prefer this axis when picking sides; auto-layout follows it",
  "inspector.leftRight": "Left → right",
  "inspector.topBottom": "Top → bottom",
  "inspector.selectANodeEdgeOrBoundaryToEditIt":
    "Select a node, edge or boundary to edit it. Right-click anything for its actions.",
  "inspector.keyboardShortcuts": "Keyboard shortcuts",
  "inspector.copyId": "Copy id",
  "inspector.copied": "Copied",
  "inspector.eachSizeSNumbersComeFromAModelS":
    "Each size's numbers come from a model's datasheet: approximate, and yours to change",
  "inspector.throughput": "Throughput",
  "inspector.highAvailability": "High availability",
  "inspector.units": "Units",
  "inspector.boxesInThePairOneCarriesTrafficTheOther":
    "Boxes in the pair: one carries traffic, the other takes over when it fails",
  "inspector.boxesSharingTheTrafficTheirThroughputAddsUp": "Boxes sharing the traffic: their throughput adds up",
  "inspector.timeThroughTheDevicePerMessage": "Time through the device, per message",
  "inspector.healthChecks": "Health checks",
  "inspector.targetsThatAreDownGetNoTraffic": "Targets that are down get no traffic",
  "inspector.messageSize": "Message size",
  "inspector.theAverageMessageTheThroughputIsConvertedWith1":
    "The average message the throughput is converted with (1 kB = 1,000 bytes)",
  "inspector.failover": "Failover",
  "inspector.howLongTrafficWaitsWhenTheActiveUnitFails":
    "How long traffic waits when the active unit fails and the standby takes over",
  "inspector.auto": "Auto",
  "inspector.addProperty": "Add property…",
  "inspector.newPropertyName": "New property name",
  "inspector.addProperty2": "Add property",
  "inspector.resize": "Resize inspector",
  "inspector.branch": "Branch",
  "inspector.campus": "Campus",
  "inspector.dataCentre": "Data centre",
  "inspector.standalone": "Standalone",
  "inspector.activeStandby": "Active-standby pair",
  "inspector.activeActive": "Active-active cluster",
  "inspector.widthValue": "Inspector width, {width, number} pixels",
  "inspector.selectedCount": "{count, plural, one {# selected} other {# selected}}",
  "inspector.stencilValue": "Stencil: {stencil} ({vendor}). Change stencil",
  // {field} is a setting's name and {value} what it's set to: "Concurrency 8", "Latency 30 ms".
  "inspector.inertGateway":
    "{field} {value} is kept in the file, but a gateway takes any number of messages at once in the simulation, so this setting doesn't change the run.",
  "inspector.inertSink":
    "{field} {value} is kept in the file, but a sink finishes each message the moment it arrives, so this setting doesn't change the run.",
  "inspector.inertGroup":
    "Consumer group “{group}” is kept in the file, but only edges out of a topic or stream have groups, so it doesn't change the run.",
  "inspector.suggestRelation": "Looks like a {relation} dependency, not a flow.",
  "inspector.secretKey": "Secret: {key}",
  "inspector.bulkStencil":
    "Stencil: {stencil}. {count, plural, one {Change the stencil of # node} other {Change the stencil of # nodes}}",
  "inspector.bulkBoundary": "{count, plural, one {Boundary of # node} other {Boundary of # nodes}}",
  "inspector.bulkRelationship": "{count, plural, one {Relationship of # edge} other {Relationship of # edges}}",
  "inspector.bulkLabel": "{count, plural, one {Label of # edge} other {Label of # edges}}",
  "inspector.copyIdValue": "Copy id {id}",
  "inspector.throughputHint": "Per unit, with its usual inspection on. Default: the {model} datasheet figure",
  "inspector.deviceRate":
    "About {rate} messages/s per unit at {size} kB each. From the {model} datasheet: approximate.",
  "inspector.sideTop": "Top",
  "inspector.sideBottom": "Bottom",
  "inspector.sideLeft": "Left",
  "inspector.sideRight": "Right",
  "inspector.limit": "Up to {limit}{unit}: saved as {limit}.",
  "inspector.propertyValue": "Value of {name}",
  "inspector.removeProperty": "Remove {name}",
  "inspector.nodes": "{count, plural, one {# node} other {# nodes}}",
  "inspector.edges": "{count, plural, one {# edge} other {# edges}}",
  "inspector.boundaries": "{count, plural, one {# boundary} other {# boundaries}}",
  "inspector.annotations": "{count, plural, one {# annotation} other {# annotations}}",
  "inspector.resizeHint":
    "Drag to resize. Arrow keys resize; Shift takes larger steps. Home/End: minimum/maximum. Enter or double-click: reset.",
  "format.byteSize": "{size} {unit}",
  "format.importList": "{before} and {last}",
  "cloud.dropboxFileMissing": "That Dropbox file no longer exists, or it was moved out of the Diagrams folder.",
  "fileToast.providerSaveFailed": "Couldn't save to {provider}. {error}",
  "fileToast.providerOpenFailed": "Couldn't open from {provider}. {error}",
  "fileToast.imageFailed": "Couldn't export the {format}. {error}",
  "fileType.terraformPlan": "Terraform plan",
  "format.importSeconds": "{duration} s",
  "format.importMinutes": "{duration} min",
  "importReport.namedCount": "{name} ×{count, number}",
  "importReport.drawioRoutesDropped":
    "{count, plural, one {# connector's hand-drawn route was left to automatic routing.} other {# connectors' hand-drawn routes were left to automatic routing.}}",
  "importReport.aclWide":
    "{action, select, both {read and write} read {read} other {write}} {scope, select, all {every topic} other {topics starting “{name}”}}",
  "importReport.aclHosts":
    "{action, select, both {read and write} read {read} other {write}} {name} from some hosts only",
  "importReport.kafkaConnections": "Connections found in settings and KafkaUser ACLs",
  "library.deleted": "Deleted “{title}”.",
  "library.duplicated": "Duplicated “{title}”.",
  "library.failed":
    "{action, select, save {Couldn't save your edits.} rename {Couldn't rename it.} duplicate {Couldn't duplicate it.} delete {Couldn't delete it.} other {Couldn't restore it.}} {error}",
  "library.storageFull": "Storage is full or blocked. Save or export this diagram before continuing.",
  "library.restoreFull": "The browser's storage is full.",
  "fileToast.tooLarge": "Couldn't import {name}. It's too large to open ({size}; the limit is {limit}).",
  "importReason.shownThroughItsQueuesAndTopics": "shown through its queues and topics",
  "importReason.shownThroughItsEventHubs": "shown through its event hubs",
  "importReason.shownThroughItsDatabases": "shown through its databases",
  "importReason.hostingPlan": "hosting plan",
  "importReason.shownThroughItsServices": "shown through its services",
  "importReason.partOfAnECSService": "part of an ECS service",
  "importReason.partOfTheCluster": "part of the cluster",
  "importReason.aSecretsValueNeverRead": "a secret's value: never read",
  "importReason.partOfKeyVault": "part of Key Vault",
  "importReason.partOfEventHubs": "part of Event Hubs",
  "importReason.encryptionKey": "encryption key",
  "importReason.anEnabledAPI": "an enabled API",
  "importReason.partOfAPIGateway": "part of API Gateway",
  "importReason.partOfALoadBalancer": "part of a load balancer",
  "fileToast.privateLink": "Private diagrams can't be shared as links. Export Interactive HTML instead.",
  "fileToast.linksOff": "Share links are turned off here. Export Interactive HTML instead.",
  "fileToast.linkOpenOff": "Opening shared links is turned off here. Ask for the diagram file instead.",
  "fileToast.shareDamaged":
    "This share link is damaged or incomplete. Ask for the link again, and make sure it was copied in full.",
  "fileToast.shareTooLarge":
    "This share link's diagram is too large. It expands to more than {size}, which is too large to open.",
  "fileToast.shareUnreadable": "This share link doesn't contain a readable diagram.",
  "fileToast.shareRefused": "This share link's diagram can't be opened: {error}",
  "passwordLink.tooLong": "This share link is too long to open.",
  "passwordLink.newer":
    "This link was made by a newer version of Live Diagrams. Reload the page to update, then open the link again.",
  "passwordLink.damaged":
    "This password-protected link is damaged or incomplete. Ask for the link again, and make sure it was copied in full.",
  "importDetail.profiles": "only in {count, plural, one {profile} other {profiles}} {names}",
  "importReason.helperNotInfrastructure": "helper, not infrastructure",
  "importKind.helpers": "helpers",
  "importReason.accessAndPermissions": "access and permissions",
  "importKind.accessAndPermissions": "access and permissions",
  "importReason.networking": "networking",
  "importKind.networking": "networking",
  "importReason.monitoring": "monitoring",
  "importKind.monitoring": "monitoring",
  "importReason.dataSource": "data source",
  "importKind.dataSources": "data sources",
  "importReason.connectsNothingInTheseFiles": "connects nothing in these files",
  "importKind.connectionsWithNoEndsHere": "connections with no ends here",
  "importReason.terraformTypeNotDrawn": "Terraform type not drawn",
  "importKind.otherTypes": "other types",
  "importKind.parts": "parts of what's drawn",
  "importKind.more": "more",
  "importDetail.supporting":
    "{count, plural, one {# supporting resource isn't drawn} other {# supporting resources aren't drawn}}: {kinds}",
  "importReason.partOf": "part of {type}",
  "cloud.value0SigninDidntReturnACodePlease": "{value0} sign-in didn't return a code. Please try again.",
  "cloud.value0SigninTimedOutPleaseTryAgain": "{value0} sign-in timed out. Please try again.",
  "cloud.theValue0SigninWindowWasClosedBefore": "The {value0} sign-in window was closed before it finished.",
  "cloud.oneDriveDidntOfferADownloadForThat": "OneDrive didn't offer a download for that file.",
  "fileDialog.makeNotPrivate": "Make this diagram not private…",
  "fileDialog.makePrivate": "Make this diagram private",
  "fileDialog.alwaysPrivate": "Always private",
  "fileDialog.private": "Private",
  "fileDialog.pngOrSvg": "PNG or SVG",
  "fileToast.laidOutOnOpen": "The diagram was laid out on open.",
  "fileToast.imported":
    "Imported “{title}”{format, select, native {} drawio { from draw.io} other { from Mermaid}}.{warning, select, none {} other { {warning}}}{more, plural, =0 {} one { (+# more)} other { (+# more)}}",
  "fileToast.files": "{count, plural, one {# file} other {# files}}",
  "fileToast.pastedText": "the pasted text",
  "fileToast.private": "Private: no share links, cloud saves or AI for this diagram.",
  "fileToast.failed":
    "{action, select, diagram {Couldn't export the diagram. {error}} image {Couldn't export the image. {error}} drawio {Couldn't export to draw.io. {error}} copyMermaid {Couldn't copy Mermaid. {error}} mermaid {Couldn't export Mermaid. {error}} html {Couldn't export the interactive HTML. {error}} shareLink {Couldn't create a share link. {error}} passwordLink {Couldn't create a link with password. {error}} share {Couldn't share the diagram. {error}} embed {Couldn't create embed code. {error}} save {Couldn't save the file. {error}} open {Couldn't open the file. {error}} copy {Couldn't keep a copy. {error}} private {Couldn't make it private. {error}} privacy {Couldn't change its privacy. {error}} other {Couldn't complete the file operation. {error}}}",
  "fileDialog.loadFailed": "Couldn't download this part of the app. Check your connection and try again.",
  "passwordLink.wrongPassword": "That password doesn't open this link. Check it and try again.",
  "fileDialog.dropToOpen": "Drop to open",
  "fileDialog.dropHint": "Opens as your diagram. Examples are never overwritten.",
  "importDetail.value0DoesntHoldADockercomposeFile": "{value0} doesn't hold a docker-compose file.",
  "importDetail.itHasNoServicesToDraw": "It has no services to draw (docker-compose files list them under services:).",
  "importDetail.volume": "volume",
  "importDetail.notAServiceDefinition": "not a service definition",
  "importDetail.theresNothingToDrawEveryService":
    "There's nothing to draw: every service is in a profile or isn't a component.",
  "importDetail.value0IsOnValue1ShownIn": "{value0} is on {value1}; shown in {value2}",
  "importDetail.value0IsntAnAsyncAPI2xOr": "{value0} isn't an AsyncAPI 2.x or 3.x document.",
  "importDetail.itHasNoAsyncAPIDocumentTo": "It has no AsyncAPI document to read.",
  "importDetail.itHasTooMuchToRead": "It has too much to read in one import.",
  "importDetail.noOperationInValue0UsesIt": "no operation in {value0} uses it",
  "importDetail.aMessageNoChannelUses": "a message no channel uses",
  "importDetail.notComponentsOfTheSystem": "not components of the system",
  "importDetail.value0IsTheDeadletterRouteOf":
    "{value0} is the dead-letter route of {value1} ({value2} sends its failures there)",
  "importDetail.value0SendsToValue1WhichInputs":
    "{value0} sends to {value1}: which input's failures go there couldn't be told, so it's drawn as an ordinary message",
  "importDetail.value0IsAQueueValue1Sends": "{value0} is a queue; {value1} sends to it through the exchange “{value2}”",
  "importDetail.value0HasNoProducerInThese": "{value0} has no producer in these files",
  "importDetail.schemaRegistryAddedMessagesOnValue0":
    "Schema Registry added: messages on {value0} use Avro or Protobuf",
  "importDetail.nothingInItCouldBeDrawn": "Nothing in it could be drawn: {value0} ({value1}).",
  "importDetail.nothingInItCouldBeDrawnMore":
    "Nothing in it could be drawn: no operation sends or receives on a channel.",
  "importDetail.theseFilesHoldMoreThanValue0":
    "These files hold more than {value0, number} YAML documents; one import reads at most that many.",
  "importDetail.notAKubernetesResourceNoKind": "not a Kubernetes resource (no kind or apiVersion)",
  "importDetail.aValue0WithNoName": "a {value0} with no name",
  "importDetail.theseFilesHoldMoreThanValue0More":
    "These files hold more than {value0, plural, one {# resources} other {# resources}}; one import reads at most that many.",
  "importDetail.theresNothingToDrawNoKubernetes": "There's nothing to draw: no Kubernetes resources were found.",
  "importDetail.foldedIntoItsOwner": "folded into its owner",
  "importDetail.shownThroughItsTopics": "shown through its topics",
  "importDetail.value0AServiceWithValue1In":
    "{value0}: a Service with {reason, select, definition {no definition} other {no workload}} in these files",
  "importDetail.scalesAWorkloadThatIsntIn": "scales a workload that isn't in these files",
  "importDetail.value0RunsUpToValue1Jobs":
    "{value0} runs up to {value1, plural, one {# jobs} other {# jobs}} at once (KEDA)",
  "importDetail.value0ScalesFromValue1ToValue2":
    "{value0} scales from {value1, number} to {value2, plural, one {# replicas} other {# replicas}} (KEDA)",
  "importDetail.value0TriggerScalingOnly": "{value0} trigger: scaling only",
  "importDetail.value0ScalesFromValue1ToValue2More":
    "{value0} scales from {value1, number} to {value2, plural, one {# replicas} other {# replicas}} (HorizontalPodAutoscaler)",
  "importDetail.settingsPastTheFirstValue0Number":
    "Settings past the first {value0, number} weren't read for connections (ConfigMaps shared by many workloads count each time)",
  "importDetail.itsACLsArentDrawnNoWorkload": "its ACLs aren't drawn: no workload in these files uses its Secret",
  "importDetail.value0KafkaUserMayValue1value2NotDrawn": "{value0} (KafkaUser) may {value1}{value2}: not drawn",
  "importDetail.shownAsItsWorkloadsFlows": "shown as its workloads' flows",
  "importDetail.noWorkloadUsesIt": "no workload uses it",
  "importDetail.notAComponent": "not a component",
  "importDetail.partOfKafka": "part of Kafka",
  "importDetail.unknownKindValue0": "unknown kind ({value0})",
  "importDetail.theresNothingToDrawTheseFiles":
    "There's nothing to draw: these files hold no workloads, Services or topics.",
  "importDetail.value0IsntValidJSONSoIt": "{value0} isn't valid JSON, so it wasn't read.",
  "importDetail.value0IsntTerraformJSON": "{value0} isn't Terraform JSON.",
  "importDetail.value0IsTerraformJSONFormatValue1":
    "{value0} is Terraform JSON format {value1}; only format 1 is read.",
  "importDetail.connectionsFromSubscriptionsMappingsAndGrants": "Connections from subscriptions, mappings and grants",
  "importDetail.modulesNestedMoreThanValue0Deep": "modules nested more than {value0, number} deep aren't read",
  "importDetail.noTypeOrName": "no type or name",
  "importDetail.theresNothingToDrawNoTerraform": "There's nothing to draw: no Terraform resources were found.",
  "importDetail.dataSource": "data source",
  "importDetail.anEmailSMSOrAppSubscription": "an email, SMS or app subscription",
  "importDetail.destroyedByThisPlan": "destroyed by this plan",
  "importDetail.theresNothingToDrawNoneOf":
    "There's nothing to draw: none of these resources is a component (queues, topics, functions, databases…).",
  "importDetail.planValue0ToAddValue1To":
    "Plan: {value0, number} to add, {value1, number} to change, {value2, number} to destroy",
  "importDetail.someReferencesWerentFollowedThePlan":
    "Some references weren't followed: the plan holds too many to read them all",
  "importDetail.noBoundaryInItFitsIn":
    "No boundary in it fits in {value0, plural, one {# nodes} other {# nodes}}, the most an import draws.",
  "importDetail.aHelmTemplateImportHelmTemplate": "a Helm template: import “helm template” output instead",
  "importDetail.terraformSourceImportTerraformShowJson":
    "Terraform source: import “terraform show -json” output instead",
  "importDetail.notReadADifferentKindOf": "not read: a different kind of file",
  "importDetail.notListed": "not listed",
  "importDetail.itWouldDrawValue0NumberValue1":
    "{value1, select, nodes {It would draw {value0, plural, one {# nodes} other {# nodes}}} connections {It would draw {value0, plural, one {# connections} other {# connections}}} boundaries {It would draw {value0, plural, one {# boundaries} other {# boundaries}}} other {It would draw {value0, number} items}}; the most an import draws is {value2, number}.",
  "importDetail.terraformTypeNotDrawn": "Terraform type not drawn",
  "importDetail.developerTool": "developer tool",
  "importDetail.emulatesAWSItsServicesArentKnown": "emulates AWS; its services aren't known from the image",
  "importDetail.value0CouldntBeReadAsYAML": "{value0} couldn't be read as YAML.",
  "importDetail.value0HasMoreThanValue1Number": "{value0} has more than {value1, number} documents.",
  "importDetail.value0IsntValidYAMLvalue1Value2": "{value0} isn't valid YAML{value1}: {value2}",
  "importDetail.thisFileHoldsTooManyValues": "This file holds too many values to read.",
  "importDetail.thisFileIsNestedTooDeeply": "This file is nested too deeply to read.",
  "importDetail.itHasTooManyReferencesRef": "It has too many references ($ref) to follow.",
  "importReport.summary":
    "Imported “{title}” from {format}: {total, select, all {{nodes, plural, one {# node} other {# nodes}}} other {{drawn, number} of {nodes, plural, one {# node} other {# nodes}}}}, {connections, plural, one {# connection} other {# connections}}.{guesses, plural, =0 {} one { # guess.} other { # guesses.}}",
  "importReport.unlisted":
    "{count, plural, one {# more connections like these aren't listed} other {# more connections like these aren't listed}}",
  "importReport.watchTraffic": "Go live and pick “{title}” to watch messages flow",
  // The Import report for exported traces. A trace is the record of one request on its way through the services; it is
  // made of spans, one per step. Notes in the report get their full stop added, so they have none here.
  // {minutes} is 0 when the time covered is short, and {seconds} is shown instead. {calls} counts calls between services
  // and to databases, queues and outside services.
  "importReport.tracesRead":
    "Read {traces, plural, one {# trace} other {# traces}} ({spans, plural, one {# span} other {# spans}}): {services, plural, one {# service} other {# services}} and {calls, plural, one {# call} other {# calls}} in {minutes, plural, =0 {{seconds, plural, one {# second} other {# seconds}}} one {# minute} other {# minutes}}",
  // {requests} is how many requests entered the system in the file; {enough} is the number needed, 50.
  "importReport.tracesThin":
    "The numbers are thin: {requests, plural, one {# request} other {# requests}} from outside, and a rate needs at least {enough, number} over 10 seconds or more. The rates in Live are stand-ins, not measured. Only their proportions come from the file",
  // About sampling: many systems keep only some of their traces.
  "importReport.tracesAllKept": "The rates are measured: the traces say every request was kept",
  "importReport.tracesScaled":
    "The rates are scaled up to all traffic, because the traces say what share of requests was kept",
  "importReport.tracesMixed":
    "The rates count only the traces in this file. Some of them say they are a sample, so real traffic is higher",
  "importReport.tracesUnknownSampling":
    "The rates count only the traces in this file. If your system keeps a sample of its traces, or the export stopped at a limit, real traffic is higher",
  // The file holds traces from {count} separate times, for example two exports made hours apart. The time between them,
  // from which there are no traces, isn't used to work out the rates.
  "importReport.tracesStretches":
    "{count, plural, one {The requests come from # stretch of time} other {The requests come from # separate stretches of time}}. The rates are for the time they cover, without the gaps between them",
  // About the Measured section and the numbers set on each service.
  "importReport.tracesOwn":
    "Times and errors are each service's own: time spent waiting for another service, and failures it passed on, count there",
  // {caller} and {callee} are names from the diagram, {times} a number such as 4.2 (calls per request). {more} counts
  // other connections like it.
  "importReport.tracesManyCalls":
    "{caller} calls {callee} {times, number} times per request. Live plays one call per connection, so {callee} gets less traffic there than was measured{more, plural, =0 {} one { (and # more connection like it)} other { (and # more connections like it)}}",
  "importReport.tracesRoom":
    "Traces don't say how many requests a service can handle at once. Live assumes twice what the measured traffic needs; set Concurrency if you know it",
  // {times} is a whole number: how much faster than measured the saved simulation "Imported traffic" runs.
  "importReport.tracesFaster":
    "Requests are rare in this file, so “Imported traffic” sends them {times, plural, one {# time} other {# times}} as fast",
  // A section of the report: each service with its measured numbers.
  "importReport.measured": "Measured",
  // Rows of that section, joined with a dot: "20/s · 12 ms on average · 95% within 40 ms · 1.3% errors".
  // {count} is shown instead of a rate when there were too few to measure one.
  "importReport.measuredCalls": "{count, plural, one {# request, no rate} other {# requests, no rate}}",
  "importReport.measuredAverage": "{time} on average",
  "importReport.measuredP95": "95% within {time}",
  "importReport.measuredErrors": "{percent} errors",
  // Used as {percent} above for a share too small to write out: "<0.1% errors".
  "importReport.lessThan": "<{value}",
  // "Not drawn" and "Couldn't read" rows: what it is, then the reason beside it.
  // Health checks: small automatic requests that only ask whether a service is running.
  "importDetail.tracesHealthChecks": "{count, plural, one {# health check} other {# health checks}}",
  "importDetail.tracesHealthChecksWhy": "not real traffic",
  "importDetail.tracesUnknownCalls": "{count, plural, one {# outgoing call} other {# outgoing calls}}",
  "importDetail.tracesUnknownCallsWhy": "the trace doesn't name what was called",
  "importDetail.tracesLostCallers": "{count, plural, one {# caller} other {# callers}}",
  "importDetail.tracesLostCallersWhy": "their part of the trace isn't in the file",
  // Stands in for a service that has no name in the file.
  "importDetail.tracesUnnamed": "Unnamed service",
  "importDetail.tracesSelfCalls": "{count, plural, one {called itself # time} other {called itself # times}}",
  "importDetail.tracesDuplicates": "{count, plural, one {# span} other {# spans}}",
  "importDetail.tracesDuplicatesWhy": "in the file more than once, counted once",
  // OpenTelemetry's other two kinds of data, which may share a file with traces.
  "importDetail.tracesOther": "Metrics and logs",
  "importDetail.tracesOtherWhy": "only traces are read",
  // Beside a file's name.
  "importDetail.tracesBadParts":
    "{count, plural, one {# part isn't valid JSON (cut off?)} other {# parts aren't valid JSON (cut off?)}}",
  "importDetail.tracesNoneInFile": "no traces in it",
  "importDetail.tracesBroken": "{count, plural, one {# span} other {# spans}}",
  "importDetail.tracesBrokenWhy": "no id or no times",
  // Errors, after "Couldn't import {file}:".
  "importDetail.tracesNoUsableSpans": "Its spans have no ids or no times, so there's nothing to draw.",
  "importDetail.tracesOnlyMetricsOrLogs": "It holds metrics or logs, but no traces. Export the traces.",
  "importDetail.tracesNotJson": "It isn't valid JSON. Export the traces again as JSON.",
  "importDetail.tracesNoSpans": "It has no spans to draw. Export traces that hold at least one request.",
  "importDetail.tracesOnlyHealthChecks": "It holds only health checks, so there's nothing to draw.",
  // Opening a Mermaid file (src/interop/mermaid). These follow "Couldn't import {file}:". {kind} is Mermaid's own word for
  // another kind of diagram, such as classDiagram.
  "mermaidImport.otherKind":
    "Only Mermaid flowcharts and sequence diagrams can be opened, and this is another kind ({kind}).",
  "mermaidImport.notMermaid":
    "A Mermaid flowchart starts with “flowchart LR” (or graph TD, etc.), and a sequence diagram starts with “sequenceDiagram”.",
  "mermaidImport.empty": "This sequence diagram has no participants.",
  // {first} is mermaidImport.line.
  "mermaidImport.nothingRead":
    "Nothing in this sequence diagram could be read. See {first}. A step looks like “Web->>API: GET /orders”.",
  "mermaidImport.tooManyParticipants": "This sequence diagram has more than {limit, number} participants.",
  "mermaidImport.tooManyConnections": "This sequence diagram would need more than {limit, number} connections.",
  // After "Imported “Checkout” from Mermaid.": sentences about what isn't in the diagram that was made.
  "mermaidImport.firstOfMany":
    "The text has {count, plural, one {# Mermaid diagram} other {# Mermaid diagrams}}. This is the first one that can be read.",
  // {lines} is a list of mermaidImport.line, with mermaidImport.more at its end when there are many.
  "mermaidImport.unread":
    "{count, plural, one {# line couldn't be read: {lines}.} other {# lines couldn't be read: {lines}.}}",
  // {line} is a line number, and {text} is how that line starts.
  "mermaidImport.line": "line {line} “{text}”",
  "mermaidImport.more": "{count, plural, one {# more} other {# more}}",
  // {things} is a list of the messages below it.
  "mermaidImport.leftOut": "Left out: {things}.",
  "mermaidImport.order": "the order of the steps",
  // Arrows that answer a call, or make one again: they have no connection of their own.
  "mermaidImport.shared": "{count, plural, one {# reply or repeated call} other {# replies or repeated calls}}",
  "mermaidImport.ownSteps": "{count, plural, one {# step inside one component} other {# steps inside one component}}",
  "mermaidImport.loops": "{count, plural, one {# loop} other {# loops}}",
  "mermaidImport.conditions": "{count, plural, one {# condition} other {# conditions}}",
  // Steps that happen at the same time.
  "mermaidImport.parallel": "{count, plural, one {# parallel part} other {# parallel parts}}",
  "mermaidImport.notes": "{count, plural, one {# note} other {# notes}}",
  // A box drawn around some participants.
  "mermaidImport.boxes": "{count, plural, one {# box} other {# boxes}}",
  // A coloured background behind some steps.
  "mermaidImport.highlights": "{count, plural, one {# highlight} other {# highlights}}",
  // The bars that show when a participant is busy.
  "mermaidImport.activations": "activation bars",
  "mermaidImport.numbers": "step numbers",
  "mermaidImport.lifetimes": "when participants start and end",
  "mermaidImport.links": "links",
  // In Mermaid, {sign} (the number sign) starts a comment, also in “Issue #42 fixed”. {first} is mermaidImport.line.
  "mermaidImport.afterHash":
    "{count, plural, one {the text after “{sign}” in {first}} other {the text after “{sign}” in # lines, such as {first}}}",
  "importReport.more": "{count, plural, one {# more} other {# more}}",
  "embedDialog.webComponent": "Web component",
  "library.storageAlmostFullPercentDeleteOrExport":
    "Storage almost full ({percent}). Delete or export diagrams you don't need.",
  "library.usedOfAboutBudgetUsed": "{used} of about {budget} used",
  "library.openNow": "Open now ·",
  "library.firstlastOfCountPluralOneDiagramOther": "{first}–{last} of {count, plural, one {#} other {#}}",
  "library.renameTitle": "Rename {title}",
  "library.duplicateTitle": "Duplicate {title}",
  "library.deleteTitle": "Delete {title}",
  "fileType.native": "Live Diagrams file",
  "fileType.open":
    "Live Diagrams, draw.io, Mermaid, docker-compose, Kubernetes, AsyncAPI, Terraform JSON and trace files",
  "fileType.drawioDiagram": "draw.io diagram",
  "fileType.dockercomposeFile": "docker-compose file",
  "fileType.asyncAPIDocument": "AsyncAPI document",
  "fileType.kubernetesManifests": "Kubernetes manifests",
  "fileType.terraformPlanOrState": "Terraform plan or state",
  // Exported traces: records of how requests moved between services (OpenTelemetry, Jaeger). Shown in the list of files
  // that can be dropped on the canvas.
  "fileType.traces": "Exported traces",
  // What a diagram was imported from, inside importReport.summary. {source} is a product name: OpenTelemetry, Jaeger,
  // Tempo or Zipkin.
  "fileType.tracesFrom": "{source} traces",
  // The toast for a trace file over the size limit. {size} and {limit} are written out ("12.4 MB", "8 MB").
  "fileToast.tracesTooLarge":
    "{name} is too large to open ({size}; the limit is {limit}). Export fewer traces or a shorter time. A file with one export per line can also be cut into parts by lines.",
  // The same for pasted traces, after "Couldn't import pasted text:". {limit} is a number of megabytes, 8.
  "fileToast.tracesTooLargeWhy": "it's over {limit, number} MB. Export fewer traces or a shorter time.",
  "password.useAtLeastCountPluralOneCharacter": "Use at least {count, plural, one {# character} other {# characters}}.",
  // A sentence after "Exported …": what became of the review comments people wrote on the diagram.
  "exportToast.noComments": "Comments on the diagram were left out.",
  "exportToast.withComments":
    "{count, plural, one {The file includes # comment.} other {The file includes # comments.}}",
  "exportToast.drawio":
    "Exported a .drawio file. {private, select, yes {This diagram is private: keep it where your team controls access.} other {Open it at app.diagrams.net or in draw.io Desktop.}}",
  "exportToast.mermaid":
    "Mermaid flowchart copied. {private, select, yes {This diagram is private: keep it where your team controls access.} other {Paste it into GitHub, Notion, Obsidian or mermaid.live.}}",
  "htmlExport.exported":
    "Exported “{name}” ({size}). {locked, select, yes {Only people with the password can open it. Send the password separately.} other {Anyone who has it can open it.}}",
  "library.keptInThisBrowserSaveOrExport": "Kept in this browser. Save or export a diagram to keep a copy elsewhere.",
  "library.browsersGiveEachSiteAbout10MB": "Browsers give each site about 10 MB for everything it keeps.",
  "library.noDiagramsYetStartANewOne":
    "No diagrams yet. Start a new one, or open a file from draw.io, Mermaid or Live Diagrams.",
  "library.private": "Private ·",
  "library.diagramTitle": "Diagram title",
  "library.rename": "Rename",
  "library.deleteUndoable": "Delete (undoable)",
  "library.libraryPages": "Library pages",
  "library.previous": "Previous",
  "library.next": "Next",
  "fileDialog.permissionToSaveValue0WasntGranted": "Permission to save “{value0}” wasn't granted.",
  "fileDialog.savedFileUnavailable": "“{value0}” could no longer be found or opened. Save again to choose a file.",
  "fileToast.openADiagramOnTheCanvasFirst": "Open a diagram on the canvas first.",
  "fileToast.exportingImage": "Exporting {format}…",
  "collab.connectionFailed": "Could not connect to this room. Check your connection or try again.",
  "collab.fileFallback": "You can send a diagram file instead. Your edits stay on this page.",
  "collab.invalidLink": "This room link is damaged or incomplete. Ask for the link again, or open a new room.",
  "collab.newRoom": "Open a new room",
  "collab.notSaved": "Not saved on this device · keep this page open",
  "fileToast.exportedValue0": "Exported {value0}.",
  "fileToast.theBrowserBlockedClipboardAccessUseDownload":
    "The browser blocked clipboard access. Use Download .mmd instead.",
  "fileToast.exportedAMermaidMmdFile": "Exported a Mermaid .mmd file.",
  "fileToast.downloadedNameThisBrowserCantSaveOver":
    "Downloaded {name}. (This browser can't save over a file, so each save is a new download.)",
  "fileToast.savedToValue0": "Saved to {value0}.",
  "fileToast.savedToValue0CtrlSSavesHereAgain": "Saved to {value0}. Ctrl+S saves here again.",
  "fileToast.savedValue0ToValue1CtrlSSavesIt":
    "Saved “{value0}” to {value1}. Ctrl+S saves it there again when it's open.",
  "fileToast.savedValue0ToValue1TheOpenDiagram":
    "Saved “{value0}” to {value1}. The open diagram has changed; save it separately.",
  "fileToast.privateDiagramsArentSavedToValue0Save":
    "Private diagrams aren't saved to {value0}. Save to this device instead.",
  "fileToast.saveToThisDevice": "Save to this device",
  "fileToast.notSavedToValue0Value1BecamePrivate":
    "Not saved to {value0}: “{value1}” became private. Save it to this device instead.",
  "fileToast.savingToValue0": "Saving to {value0}…",
  "fileToast.savedToValue0AsValue1": "Saved to {value0} as {value1}.",
  "fileToast.savedValue0ToValue1AsValue2The":
    "Saved “{value0}” to {value1} as {value2}. The open diagram has changed; save it separately.",
  "fileToast.openInValue0": "Open in {value0}",
  "fileToast.couldntImportValue0Value1": "Couldn't import {value0}. {value1}",
  "fileToast.details": "Details",
  "fileToast.couldntReadName": "Couldn't read {name}.",
  "fileToast.openingTheSharedDiagram": "Opening the shared diagram…",
  "fileToast.openedTheSharedDiagramValue0ItsKept":
    "Opened the shared diagram “{value0}”. It's kept apart from your own diagrams.",
  "fileToast.anotherDiagramOpenedWhileThisOneWas":
    "Another diagram opened while this one was unlocking. Enter the password again to open it.",
  "fileToast.thatDoesntLookLikeALiveDiagrams":
    "That doesn't look like a Live Diagrams share link (it should contain #d=… or #e=…).",
  "fileToast.savedACopyOfValue0ToYour": "Saved a copy of “{value0}” to Your diagrams.",
  "fileToast.savedAPrivateCopyOfValue0To": "Saved a private copy of “{value0}” to Your diagrams.",
  "fileToast.thisDiagramIsNoLongerPrivate": "This diagram is no longer private.",
  "fileToast.signedOutOfValue0": "Signed out of {value0}.",
  "fileToast.thePasswordprotectedDiagramWasntOpenedReloadThe":
    "The password-protected diagram wasn't opened. Reload the page to enter the password.",
  "fileToast.export": "Export",
  "password.easyToGuessTryFourOrMore": "Easy to guess. Try four or more random words.",
  "password.strong": "Strong.",
  "password.fairLongerIsStrongerTryFourOr": "Fair. Longer is stronger: try four or more random words.",
  "htmlExport.theViewerCouldntBeDownloadedValue0Check":
    "The viewer couldn't be downloaded ({value0}). Check your connection and try again.",
  "htmlExport.encryptingTheHTMLFile": "Encrypting the HTML file…",
  "htmlExport.makingTheHTMLFile": "Making the HTML file…",
  "htmlExport.couldntExportTheInteractiveHTMLValue0": "Couldn't export the interactive HTML. {value0}",
  "storage.thisBrowserCantOpenFilesFromHere": "This browser can't open files from here.",
  "storage.couldntReadValue0": "Couldn't read {value0}.",
  "cloud.theLabelSigninWindowWasBlockedAllow":
    "The {label} sign-in window was blocked. Allow pop-ups for this site and try again.",
  "cloud.supersededByANewerLabelSignin": "Superseded by a newer {label} sign-in.",
  "cloud.labelAccessWasntGrantedSoLiveDiagrams":
    "{label} access wasn't granted, so Live Diagrams can't open or save files there.",
  "cloud.yourOrganizationsAdminHasToApproveLive":
    "Your organization's admin has to approve Live Diagrams before you can use {label} with this account.",
  "cloud.labelSigninFailedValue1": "{label} sign-in failed ({value1}).",
  "cloud.couldntReachLabelToSignInCheck": "Couldn't reach {label} to sign in. Check your connection.",
  "cloud.labelSigninIsntSetUpForThis":
    '{label} sign-in isn\'t set up for this site yet: its app registration needs this address as a "Single-page application" redirect URI.',
  "cloud.labelSigninIsntSetUpForThisMore":
    "{label} sign-in isn't set up for this address (the redirect URI isn't registered).",
  "cloud.labelSigninExpiredPleaseTryAgain": "{label} sign-in expired. Please try again.",
  "cloud.labelSigninIsBusyRightNowStatus": "{label} sign-in is busy right now ({status}). Try again in a moment.",
  "cloud.couldntReachLabelToActionCheckYour":
    "{action, select, read_the_file_details {Couldn't reach {label} to read the file details. Check your connection.} download_the_file {Couldn't reach {label} to download the file. Check your connection.} save_the_file {Couldn't reach {label} to save the file. Check your connection.} update_the_file {Couldn't reach {label} to update the file. Check your connection.} list_your_diagrams {Couldn't reach {label} to list your diagrams. Check your connection.} read_the_file {Couldn't reach {label} to read the file. Check your connection.} other {Couldn't reach {label} to complete the file operation. Check your connection.}}",
  "cloud.oneDriveRefusedToActionLiveDiagramsCan":
    "{action, select, read_the_file_details {OneDrive refused to read the file details. Live Diagrams can only use files in its own folder (Apps › Diagrams).{value1}} download_the_file {OneDrive refused to download the file. Live Diagrams can only use files in its own folder (Apps › Diagrams).{value1}} save_the_file {OneDrive refused to save the file. Live Diagrams can only use files in its own folder (Apps › Diagrams).{value1}} update_the_file {OneDrive refused to update the file. Live Diagrams can only use files in its own folder (Apps › Diagrams).{value1}} list_your_diagrams {OneDrive refused to list your diagrams. Live Diagrams can only use files in its own folder (Apps › Diagrams).{value1}} read_the_file {OneDrive refused to read the file. Live Diagrams can only use files in its own folder (Apps › Diagrams).{value1}} other {OneDrive refused to complete the file operation. Live Diagrams can only use files in its own folder (Apps › Diagrams).{value1}}}",
  "cloud.oneDriveIsntConfiguredForThisSite": "OneDrive isn't configured for this site.",
  "cloud.dropboxRefusedToActionTheAppIsnt":
    "{action, select, read_the_file_details {Dropbox refused to read the file details: the app isn't set up with the permissions Live Diagrams needs.} download_the_file {Dropbox refused to download the file: the app isn't set up with the permissions Live Diagrams needs.} save_the_file {Dropbox refused to save the file: the app isn't set up with the permissions Live Diagrams needs.} update_the_file {Dropbox refused to update the file: the app isn't set up with the permissions Live Diagrams needs.} list_your_diagrams {Dropbox refused to list your diagrams: the app isn't set up with the permissions Live Diagrams needs.} read_the_file {Dropbox refused to read the file: the app isn't set up with the permissions Live Diagrams needs.} other {Dropbox refused to complete the file operation: the app isn't set up with the permissions Live Diagrams needs.}}",
  "cloud.dropboxRefusedToAction":
    "{action, select, read_the_file_details {Dropbox refused to read the file details.} download_the_file {Dropbox refused to download the file.} save_the_file {Dropbox refused to save the file.} update_the_file {Dropbox refused to update the file.} list_your_diagrams {Dropbox refused to list your diagrams.} read_the_file {Dropbox refused to read the file.} other {Dropbox refused to complete the file operation.}}",
  "cloud.dropboxIsntConfiguredForThisSite": "Dropbox isn't configured for this site.",
  "cloud.openingValue0": "Opening {value0}…",
  "cloud.googleDriveRefusedToActionLiveDiagrams":
    "{action, select, read_the_file_details {Google Drive refused to read the file details. Live Diagrams can only open files you pick with it or that it created.{value1}} download_the_file {Google Drive refused to download the file. Live Diagrams can only open files you pick with it or that it created.{value1}} save_the_file {Google Drive refused to save the file. Live Diagrams can only open files you pick with it or that it created.{value1}} update_the_file {Google Drive refused to update the file. Live Diagrams can only open files you pick with it or that it created.{value1}} list_your_diagrams {Google Drive refused to list your diagrams. Live Diagrams can only open files you pick with it or that it created.{value1}} read_the_file {Google Drive refused to read the file. Live Diagrams can only open files you pick with it or that it created.{value1}} other {Google Drive refused to complete the file operation. Live Diagrams can only open files you pick with it or that it created.{value1}}}",
  "cloud.thatGoogleDriveFileNoLongerExists":
    "That Google Drive file no longer exists, or Live Diagrams no longer has access to it.",
  "cloud.couldntLoadGooglesSigninScriptCheckYour":
    "Couldn't load Google's sign-in script. Check your connection, or whether an ad blocker is blocking Google.",
  "cloud.couldntLoadTheGooglePicker": "Couldn't load the Google Picker.",
  "cloud.googleDriveAccessWasntGranted": "Google Drive access wasn't granted.",
  "cloud.googleSigninFailedValue0": "Google sign-in failed ({value0}).",
  "cloud.googleSigninWasClosedBeforeItFinished": "Google sign-in was closed before it finished.",
  "cloud.theGoogleSigninWindowWasBlockedAllow":
    "The Google sign-in window was blocked. Allow pop-ups for this site and try again.",
  "cloud.googleSigninFailed": "Google sign-in failed.",
  "cloud.googleDriveIsntConfiguredForThisSite": "Google Drive isn't configured for this site.",
  "cloud.googleSigninIsntAvailableRightNow": "Google sign-in isn't available right now.",
  "cloud.supersededByANewerSigninRequest": "Superseded by a newer sign-in request.",
  "fileToast.exportedNodesPluralOneNodeOtherNodes":
    "Exported {nodes, plural, one {# nodes} other {# nodes}} and {edges, plural, one {# edges} other {# edges}}. Anyone who has this file can open it.",
  "fileDialog.characters": "{count, plural, one {# character} other {# characters}}",
  "fileDialog.longLink":
    "This link is long ({length}). Some chat apps and email clients cut long links off. For big diagrams, share the <b>.diagram.json</b> file instead (or save it to Google Drive and share that).",
  "embedDialog.publicNote":
    "<b>Anyone who can see the page can open this diagram.</b> It's inside the code. For a work diagram, use Share… ▸ Embed in your app.",
  "embedDialog.hostNote":
    "<b>The diagram never leaves your app. Live Diagrams only provides the viewer.</b> Serve the diagram file from your app, behind its own sign-in; your page fetches it and hands it to the viewer. It's never in a URL and never sent to livediagrams.dev.",
  "fileDialog.diagramCounts":
    "{nodes, plural, one {# nodes} other {# nodes}}, {edges, plural, one {# edges} other {# edges}}{simulations, plural, =0 {} one {, # simulation} other {, # simulations}}",
  "embedDialog.exampleByName": "Example by name",
  "embedDialog.inTheLink": "In the link",
  "fileDialog.play": "Play “{title}”",
  "fileDialog.detected": "Detected: {format}",
  "fileDialog.pagesSubtitle": "“{name}” has {count, plural, one {# pages} other {# pages}}. Which one should open?",
  "fileDialog.options": "Options",
  "imageDialog.summary":
    "{kind, select, svg {SVG, scalable} other {PNG, {scale}× resolution{transparent, select, yes {, transparent background} other {}}}}{withTitle, select, yes {} other {, without the title}}",
  "fileDialog.downloadFormat": "Download {format}",
  "passwordLink.note":
    "<b>Send the password separately.</b> Anyone with the link and the password can open it. Nothing is uploaded, and a forgotten password can't be recovered.",
  "htmlExport.anyone": "Anyone who has this file can open it.",
  "htmlExport.protectedNote":
    "<b>Only people with the password can open it.</b> Send the password separately, not with the file.",
  "htmlExport.accessNote":
    "<b>Anyone who has this file can open it.</b> Keep it where your team already controls access, such as SharePoint, Confluence or a private repository.",
  "htmlExport.simulationCount": "{count, plural, one {# simulation} other {# simulations}}",
  "htmlExport.playsWhenOpened": "plays “{title}” when opened",
  "password.minimum":
    "At least {count, plural, one {# character} other {# characters}}. Several random words work well.",
  "storageDialog.title": "Open from {provider}",
  "storageDialog.folder": "Diagrams saved in {folder}",
  "storageDialog.signOut": "Sign out of {provider}",
  "storageDialog.empty": "No diagrams here yet. Save one with File → Save to ▸ {provider}.",
  "importReport.drew":
    "Drew {nodes, plural, one {# node} other {# nodes}}{boundaries, plural, =0 { and } other {, }}{connections, plural, one {# connection} other {# connections}}{boundaries, plural, =0 {} one { and # boundary} other { and # boundaries}}.",
  "importReport.trafficDuration": "{rate} for {duration}",
  "importReport.aGuess": ", a guess",
  "importReport.boundariesSelected": "Boundaries ({selected, number} of {total, number} selected)",
  "importDetail.scalingWorkExhausted":
    "Scaler dependencies were not resolved because the import's dependency work limit was reached. Scaling was not imported for this workload. Import a smaller selection to include its broker and consumer group route.",
  "importReport.scalingDependencies":
    "Required scaling sources and consumer-group routes are included automatically, even outside the selected boundaries.",
  "importDetail.scalingSourceOmitted":
    "Scaling was not imported: its broker or consumer-group route is missing. Include them and import again, or choose a supported preset.",
  "importReport.pickLede":
    "It has {count, plural, one {# nodes} other {# nodes}}, more than a diagram reads well, so only some boundaries are drawn. The ones with the most flows come first; tick others to draw them as a new diagram.",
  "importReport.groupCounts":
    "{nodes, plural, one {# node} other {# nodes}} · {flows, plural, one {# flow} other {# flows}}",
  "importReport.drawThese": "Draw these ({count, plural, one {# node} other {# nodes}})",
  "importReport.overLimit":
    "{count, plural, one {# nodes ticked} other {# nodes ticked}}, over the {limit} an import draws: untick some.",
  "importReport.alreadyDrawn": "{count, plural, one {# nodes ticked} other {# nodes ticked}}: these are drawn.",
  "importReport.ticked": "{count, plural, one {# nodes ticked} other {# nodes ticked}}.",
  "importReport.stencilFor": "{stencil} for {name}",
  "importReport.anotherStencil": "Another stencil for {name}",
  "importReport.otherStencil": "Other stencil for {name}",
  "fileDialog.shareLink": "Share link",
  "fileDialog.anyoneWithTheLinkCanOpenIt": "Anyone with the link can open it and keep an editable copy.",
  "fileDialog.open": "Open",
  "fileDialog.copyLink": "Copy link",
  // A checkbox, on by default: whether the link carries the review comments people wrote on the diagram.
  "fileDialog.includeComments":
    "{count, plural, one {Include the # comment on this diagram} other {Include the # comments on this diagram}}",
  "fileDialog.commentsLeftOut": "The comments on this diagram aren't included.",
  "fileDialog.theDiagramLivesInsideTheLinkItself":
    "The diagram lives inside the link itself (after the #), so it's never uploaded anywhere. Opening it never overwrites the recipient's own diagrams.",
  "fileDialog.embedPreview": "Embed preview",
  "fileDialog.embedCode": "Embed code",
  "fileDialog.aPrivateDiagramEmbedsOnlyWhereYour":
    "A private diagram embeds only where your own app supplies it. Viewers can pan, zoom and play it.",
  "fileDialog.showThisDiagramInsideYourOwnApp":
    "Show this diagram inside your own app or intranet. Viewers can pan, zoom and play it, not edit it.",
  "fileDialog.pasteThisIntoABlogPostWiki":
    "Paste this into a blog post, wiki or docs page. Viewers can pan and zoom, not edit.",
  "fileDialog.saveTheDiagramFileToServeFrom": "Save the diagram file to serve from your app",
  "fileDialog.openViewer": "Open viewer",
  "fileDialog.copyCode": "Copy code",
  "fileDialog.whereTheDiagramComesFrom": "Where the diagram comes from",
  "fileDialog.code": "Code",
  "fileDialog.preparingPreview": "Preparing preview…",
  "fileDialog.fileInYourApp": "File in your app",
  "fileDialog.height": "Height",
  "fileDialog.fitsTheDiagram": "Fits the diagram",
  "fileDialog.live": "Live",
  "fileDialog.staticDiagram": "Static diagram",
  "fileDialog.pasteADiagram": "Paste a diagram",
  "fileDialog.liveDiagramsJSONDrawioXMLAMermaid":
    "Live Diagrams JSON, draw.io XML, a Mermaid flowchart or sequence, a docker-compose file, Kubernetes manifests, an AsyncAPI document, a Terraform plan (terraform show -json) or a file of traces (OpenTelemetry or Jaeger JSON). The format is detected for you.",
  "fileDialog.readClipboard": "Read clipboard",
  "fileDialog.import": "Import",
  "fileDialog.diagramText": "Diagram text",
  "fileDialog.openAShareLink": "Open a share link",
  "fileDialog.itOpensInItsOwnSharedSlot": "It opens in its own “Shared” slot, so your diagrams stay as they are.",
  "fileDialog.chooseAPage": "Choose a page",
  "fileDialog.exportImage": "Export image",
  "fileDialog.theWholeDiagramAtFullSizeWhatever": "The whole diagram at full size, whatever part of it is on screen.",
  "fileDialog.format": "Format",
  "fileDialog.title": "Title",
  "fileDialog.diagramTitleAndDescription": "Diagram title and description",
  "fileDialog.resolution": "Resolution",
  "fileDialog.background": "Background",
  "fileDialog.transparent": "Transparent",
  "fileDialog.shareLinkCopiedAnyoneWithTheLink": "Share link copied. Anyone with the link can open the diagram.",
  "fileDialog.couldntCopyAutomaticallySelectTheLinkAnd": "Couldn't copy automatically. Select the link and copy it.",
  "fileDialog.embedCodeCopied": "Embed code copied.",
  "fileDialog.couldntCopyAutomaticallySelectTheCodeAnd": "Couldn't copy automatically. Select the code and copy it.",
  "fileDialog.theBrowserDidntAllowReadingTheClipboard":
    "The browser didn't allow reading the clipboard. Paste with Ctrl+V instead.",
  "fileDialog.unrecognisedFormat": "Unrecognised format",
  "fileDialog.waitingForText": "Waiting for text",
  "passwordLink.linkWithPassword": "Link with password",
  "passwordLink.theDiagramIsEncryptedInThisBrowser":
    "The diagram is encrypted in this browser before it goes into the link.",
  "passwordLink.copyAgain": "Copy again",
  "passwordLink.thisLinkIsLongSomeChatApps": "This link is long. Some chat apps and email clients cut long links off.",
  "passwordLink.thisDiagramIsPasswordprotected": "This diagram is password-protected",
  "passwordLink.enterThePasswordYouWereGivenIts":
    "Enter the password you were given. It's checked in this browser; nothing is sent anywhere.",
  "passwordLink.password": "Password",
  "passwordLink.linkWithPasswordCopiedSendThePassword": "Link with password copied. Send the password separately.",
  "passwordLink.encrypting": "Encrypting…",
  "passwordLink.unlocking": "Unlocking…",
  "password.show": "Show",
  "storageDialog.loadingYourDiagrams": "Loading your diagrams…",
  "storageDialog.tryAgain": "Try again",
  "importReport.selectIt": "Select it",
  "importReport.importReport": "Import report",
  "importReport.readOnThisDeviceNothingWasUploaded": "Read on this device. Nothing was uploaded.",
  "importReport.thisDiagramIsntPrivate": "This diagram isn't private.",
  "importReport.makeItPrivate": "Make it private",
  "importReport.filePrivacy": "File ▸ Privacy",
  "importReport.checkTheseGuesses": "Check these guesses",
  "importReport.importedTraffic": "Imported traffic",
  "importReport.notDrawn": "Not drawn",
  "importReport.opensANewDiagramWithEveryResource": "Opens a new diagram with every resource as a node",
  "importReport.drawEverything": "Draw everything",
  "importReport.couldntRead": "Couldn't read",
  "importReport.opensANewDiagramWithTheTicked":
    "Opens a new diagram with the ticked boundaries; this one stays as it is",
  "importReport.searchStencils": "Search stencils",
  "importReport.other": "Other…",
  "importReport.thatNodeIsntInTheDiagramAny": "That node isn't in the diagram any more.",
  "importReport.connectionsFoundInSettings": "Connections found in settings",
  "importReport.nothingTicked": "Nothing ticked.",
  "htmlExport.interactiveHTML": "Interactive HTML",
  "htmlExport.oneFileWithTheDiagramAndIts":
    "One file with the diagram and its simulations, to open in any browser. It makes no requests and needs no internet.",
  "htmlExport.downloadHTML": "Download HTML",
  "htmlExport.requireAPassword": "Require a password",
  "htmlExport.encryptsTheWholeDiagramTitleIncludedOnly":
    "Encrypts the whole diagram, title included; only the file’s size shows. The password is never stored or sent and can’t be recovered: if it’s lost, export again.",
  "htmlExport.banner": "Banner",
  "htmlExport.egConfidentialInternalUseOnly": "e.g. Confidential: internal use only",
  "htmlExport.theme": "Theme",
  "htmlExport.simulations": "Simulations",
  "htmlExport.simulationsToInclude": "Simulations to include",
  "htmlExport.whenOpened": "When opened",
  "htmlExport.showTheDiagramNotPlaying": "Show the diagram, not playing",
  "htmlExport.noSimulations": "no simulations",
  "htmlExport.opensWithoutPlaying": "opens without playing",
  "htmlExport.withABanner": "with a banner",
  "htmlExport.light": "Light",
  "htmlExport.dark": "Dark",
  // The review report: a dialog (File ▸ Export as ▸ Review report…) and the document it makes, which people attach to a
  // design doc or print. It must never sound as if its numbers were measured on a real system.
  "report.title": "Review report",
  "report.subtitle": "One document with what this diagram shows and what its simulations found",
  "report.include": "What to include",
  // Beside a section's box: there's nothing in the diagram for it.
  "report.noneSaved": "No simulations saved",
  // The same, for a section about components when the diagram has only notes.
  "report.noComponents": "No components",
  // The section is still being worked out.
  "report.working": "Working…",
  "report.waiting": "Waiting",
  // {done} of {total} components have been taken down.
  "report.tried": "{done, number} of {total, number}",
  // {index} of {total} simulations.
  "report.playing": "{index, number} of {total, number}",
  "report.notDone": "Didn't work",
  "report.tryAgain": "Try again",
  // The whole report's state, also read out by screen readers.
  "report.statusWorking":
    "{count, plural, one {Working out # section. You can already read the rest.} other {Working out # sections. You can already read the rest.}}",
  "report.statusReady": "The report is ready.",
  "report.statusPartly":
    "{count, plural, one {Ready, but # section couldn't be worked out.} other {Ready, but # sections couldn't be worked out.}}",
  // A choice between the rates set on the diagram and those of a saved simulation.
  "report.assumedTraffic": "Traffic for capacity, outages and monthly use",
  "report.preview": "Preview of the report",
  "report.saveHtml": "Save as HTML",
  "report.saveMarkdown": "Save as Markdown",
  "report.copyMarkdown": "Copy as Markdown",
  "report.print": "Print or save as PDF",
  "report.saved": "Saved {name}",
  "report.copied": "Report copied as Markdown",
  "report.copyFailed": "The browser blocked the clipboard. Use Save as Markdown.",
  "report.privacyNote": "The report is made on this device. Anyone you give it to can read everything in it.",
  "report.darkPicture": "The picture has the app's dark colours. Switch to the light theme first for a light one.",
  "report.nothingToReport": "There's nothing on this diagram to report yet.",
  // The document. Its title, when the diagram has none.
  "report.untitled": "Untitled diagram",
  "report.madeOn": "Review report · {date}",
  "report.private": "This diagram is private. Share this report only with people who may see it.",
  "report.disclaimer":
    "Everything about traffic, capacity and failures in this report was estimated or simulated from the diagram. Nothing was measured on the real system.",
  "report.size":
    "{nodes, plural, one {# component} other {# components}}, {edges, plural, one {# connection} other {# connections}} and {groups, plural, =0 {no boundaries} one {# boundary} other {# boundaries}}",
  // Headings of the sections.
  "report.picture": "Diagram",
  "report.components": "Components and connections",
  "report.capacity": "Capacity",
  "report.simulations": "Saved simulations",
  "report.outages": "What breaks first",
  "report.checks": "Checks",
  "report.limits": "What these numbers rest on",
  "report.worstOutage": "Worst outage",
  // A line of the summary, or about one component: "Orders API: more arrives than it can handle."
  "report.labelled": "{label}: {value}",
  // On the first page, only on paper. The diagram is too large to print there.
  "report.pictureLast": "The diagram is on the last page.",
  // The traffic that the summary's numbers were worked out with. {rate} comes with its unit ("5/s").
  "report.trafficAssumed": "Traffic assumed",
  "report.trafficFrom": "{rate} from {names}",
  "report.trafficFromMany": "{count, plural, one {{rate} from # source} other {{rate} from # sources}}",
  // The same for traffic that changes: {rate} is its peak.
  "report.trafficUpTo": "up to {rate} from {names}",
  "report.trafficUpToMany": "{count, plural, one {up to {rate} from # source} other {up to {rate} from # sources}}",
  // What the outages were played with. {sent} is a list of the messages below, each from one source.
  "report.trafficPlayed": "{sent}, in {seconds} s",
  "report.trafficSent": "{count, plural, one {# message} other {# messages}} from {name}",
  // {rate} comes with its unit ("10/s"), or is the message after this one.
  "report.trafficSentAt": "{count, plural, one {# message} other {# messages}} from {name} ({rate})",
  // The same, when a simulation starts some of them at a moment of its own, on top of the rate.
  "report.trafficSentAtAndMore":
    "{count, plural, one {# message} other {# messages}} from {name} ({rate}, and some at set moments)",
  // The lowest and the highest rate in that time: "0/s to 80/s".
  "report.trafficRange": "{low} to {high}",
  // After those of a few sources: what all the others sent together.
  "report.trafficSentMore":
    "{count, plural, one {# message} other {# messages}} from {sources, plural, one {# other source} other {# other sources}}",
  // After one of those above: "up to 80/s from Shoppers · simulation “The sale opens”".
  "report.trafficIn": "simulation “{simulation}”",
  // Under the picture. {names} are boundaries, each drawn as one card instead of what's in it.
  "report.collapsed":
    "{count, plural, one {{names} is drawn closed, as one card. The report covers what's inside it too.} other {{names} are drawn closed, as one card each. The report covers what's inside them too.}}",
  // In place of a section that isn't ready.
  "report.pending": "Still being worked out…",
  "report.failed": "This couldn't be worked out: {reason}",
  "report.failedGeneral": "something went wrong.",
  "report.failedChanged": "the diagram changed while the report was being made.",
  // After a list that was cut.
  "report.more": "{count, plural, one {And # more.} other {And # more.}}",
  "report.shortened": "(Shortened)",
  "report.empty": "There are no components on this diagram.",
  "report.noMermaid":
    "The diagram is too large to draw in Markdown. Attach a picture of it, or save the report as HTML.",
  // The same for a diagram of only notes, which Mermaid can't draw.
  "report.noMermaidNotes": "Notes can't be drawn in Markdown. Save the report as HTML to have the picture.",
  // Column headings.
  "report.kind": "Kind",
  "report.from": "From",
  "report.to": "To",
  // Request, message, or what one reads from the other.
  "report.how": "How",
  "report.details": "Details",
  "report.connections": "Connections",
  "report.notes": "Notes on the diagram",
  "report.noBoundary": "Outside any boundary",
  // One setting: "Replicas 3".
  "report.setting": "{name} {value}",
  // The same when nobody set it, so the app's own value is used.
  "report.settingDefault": "{name} {value} (default)",
  "report.defaultsNote": "“Default” marks a value that isn't set on the diagram. The app used its own.",
  "report.autoscaling": "Autoscaling",
  "report.instances": "{min, number} to {max, number} instances",
  "report.gbps": "{value} Gbps",
  "report.cache": "Cache",
  // {types} are message types: "OrderPlaced, OrderPaid".
  "report.onlyTypes": "Only {types}",
  // Which traffic a section's numbers assume.
  "report.trafficOwn": "With the traffic set on the diagram.",
  "report.trafficSaved": "With the traffic of the simulation “{simulation}”.",
  // Columns of the capacity table: messages arriving, the most it can handle, and one as a share of the other.
  "report.demand": "Arrives",
  "report.limit": "Can handle",
  "report.used": "Share used",
  "report.noLimit": "No limit is modelled for {names}.",
  // {change} is a change to the diagram: "Payments 2 → 5 replicas".
  "report.wouldFix": "Suggested change: {change}",
  // How much more traffic the system could take.
  "report.headroom": "More traffic",
  "report.headroomTooLong":
    "How much more traffic it can take couldn't be worked out here: this diagram takes too long to play at higher rates.",
  "report.headroomUnknown": "How much more traffic it can take couldn't be worked out.",
  "report.headroomBasis":
    "1× is the traffic above. Higher multiples of it were tried too, up to 10×, at peak rates and with the instances on the diagram. Later events, bursts and scaling aren't counted.",
  "report.noSimulations": "No simulations are saved with this diagram.",
  "report.simulated":
    "Each simulation was played for this report. An expectation is something its author wrote down that should hold. The seed makes a simulation's chance events the same every time.",
  "report.tooBig":
    "{count, plural, one {Not played, because it starts too much traffic to play here: {names}} other {Not played, because they start too much traffic to play here: {names}}}",
  "report.unplayed": "Not played, because time ran out: {names}",
  "report.traffic": "Traffic:",
  // Simulated time, not how long someone waited.
  "report.playedFor": "Played for {time} of simulated time",
  // The number that makes a simulation's chance events the same each time.
  "report.seed": "Seed {seed}",
  "report.nothingLost": "No messages lost",
  "report.capped": "Stopped after a minute, before its end: its expectations aren't decided.",
  // The same for a simulation without expectations.
  "report.cappedOnly": "Stopped after a minute, before its end.",
  "report.noExpectations": "It has no expectations, so nothing passes or fails here.",
  "report.expectation": "Expectation",
  "report.target": "Must hold",
  "report.measured": "In the simulation",
  "report.result": "Result",
  "report.passed": "Passed",
  "report.failedResult": "Failed",
  "report.undecided": "Not decided",
  // When an expectation is judged: "at 12 s".
  "report.at": "at {time}",
  // A value and the moment it was read: "132 at 8.2 s".
  "report.measuredAt": "{value} at {time}",
  "report.latencyBudgets": "Slowest steps",
  "report.faults": "Faults it plays",
  "report.outage": "Taken down",
  "report.whatHappens": "What happens",
  // {count} messages. The column before says how much of the traffic didn't arrive, and this is where it went.
  "report.toDeadLetter":
    "{count, plural, one {No messages lost, but # went to a dead-letter queue instead of arriving} other {No messages lost, but # went to a dead-letter queue instead of arriving}}",
  // Findings someone ignored on purpose.
  "report.accepted": "Accepted",
  "report.acceptedNote": "Found, and ignored in this diagram on purpose.",
  "report.checksOff": "Checks turned off for this diagram: {names}",
  "report.planned": "Lost on purpose",
  // Heading of a column with quantities: how much is used in a month.
  "report.inAMonth": "In a month",
  "report.notCounted": "Not counted: {names}.",
  // {date}: when someone typed the prices.
  "report.pricesTyped": "Prices typed {date}.",
  "report.notMeasured":
    "Nothing here was measured on a running system. The numbers follow from the diagram's settings, so they are as good as those settings.",
  "report.assumedCount":
    "{count, plural, one {# setting isn't set on the diagram. The app's default stands in for it and is marked as default.} other {# settings aren't set on the diagram. The app's defaults stand in for them and are marked as default.}}",
  "report.aboutCapacity":
    "Capacity is worked out for steady traffic at its peak rate. It doesn't show bursts, or how long a queue takes to empty.",
  "report.aboutSimulations":
    "A simulation plays at most one minute of simulated time here. Chance events follow its seed, so playing it again gives the same results.",
  "report.aboutOutages":
    "What breaks first takes one component down at a time and brings it back. It doesn't try two outages at once, or a slow component.",
  "report.aboutCost": "Monthly use assumes that this traffic runs all month. Prices appear only if someone typed them.",
  "report.aboutChecks":
    "Checks compare the diagram with common practice. A clean result doesn't mean that the design is right.",
  "report.notModelled":
    "Not modelled: packet loss, crashes from running out of memory, garbage collection, noisy neighbours, and anything that isn't on the diagram.",
  "report.madeWith": "Made with Live Diagrams.",
  "report.madeWithBuild": "Made with Live Diagrams, build {build}.",
  // {revision} is a short code of the simulation's rules: "p4".
  "report.model": "Simulation model {revision}.",
  "planning.labOutage": "Planning: consumer outage",
  "planning.labAnalysisLimit": "Planning: explanation unavailable, current counters retained",
  "planning.labManyGroups": "Planning: live consumer-group details",
  "planning.labOrders": "Planning: Orders",
  "planning.labConnections": "Planning: shared connections",
  // Monthly use: what each component of the diagram would use in a month at the simulation's traffic (requests, hours,
  // tokens), and what that costs at prices the person types. A panel section in Live, and one in the Inspector.
  "cost.title": "Monthly use",
  "cost.lead": "What this would use if this traffic ran all month (730 hours).",
  // Beside cost.lead, when the simulation's traffic goes up and down.
  "cost.steady": "Spikes, ramps and bursts count at their steady rate.",
  "cost.timed": "Outages and other changes during the simulation aren't counted.",
  // "Line": one row of the list below. "Looks none up": the app never fetches a price from anywhere.
  "cost.noPrices":
    "Add a price to any line to see what it costs. Prices are yours: the app has none and looks none up.",
  // The same place in a file that can only be read, where nobody can type a price.
  "cost.noPricesHere": "No prices are saved with this diagram.",
  "cost.nothingCounted":
    "Nothing here has a billing rule yet. Functions, queues, gateways, services and databases have one.",
  // {cost} is an amount with its currency, already formatted: "$5,570".
  "cost.total": "About {cost} a month",
  "cost.about": "about {cost}",
  // {date} is the day the person typed the prices: "Dec 24, 2026".
  "cost.asOf": "Prices typed {date}",
  // {count} components in the list. The total is the sum of the priced ones.
  "cost.missing":
    "{count, plural, one {# component isn't fully priced, so it's missing or only partly in the total.} other {# components aren't fully priced, so they're missing or only partly in the total.}}",
  // {count} components. {shared} is the total's currency code: "EUR".
  "cost.foreign":
    "{count, plural, one {# component is priced in another currency, so it isn't in the {shared} total.} other {# components are priced in other currencies, so they aren't in the {shared} total.}}",
  // Beside the total: how much it differs from what "Compare with" chose. {percent}: "62%".
  "cost.moreBy": "{cost} more ({percent})",
  "cost.lessBy": "{cost} less ({percent})",
  // Beside a quantity: a signed difference. {value}: "497 million", or an amount of money.
  "cost.more": "+{value}",
  "cost.less": "−{value}",
  // Label of a menu: "When I opened this", then the saved simulations by title.
  "cost.compareWith": "Compare with",
  "cost.sinceOpened": "When I opened this",
  // Headings over groups of components in the list. The next six are kinds of components.
  "cost.byCost": "Biggest cost first",
  "cost.kindFunction": "Functions",
  "cost.kindMessaging": "Queues, topics and streams",
  "cost.kindGateway": "Gateways and load balancers",
  "cost.kindService": "Services",
  "cost.kindStore": "Databases and storage",
  "cost.kindModel": "Language models",
  // What a vendor bills, each the name of a quantity a month. Also in tables, and as {driver} in the messages below.
  "cost.requests": "Requests",
  "cost.operations": "Operations",
  "cost.readsAndWrites": "Reads and writes",
  "cost.reads": "Reads",
  "cost.writes": "Writes",
  "cost.deliveries": "Deliveries",
  // Memory in GB times the seconds a function runs: the unit AWS and Azure bill functions by.
  "cost.gbSeconds": "GB-seconds",
  "cost.instanceHours": "Instance hours",
  // Processor cores times hours, as vendors' price pages name it.
  "cost.vcpuHours": "vCPU hours",
  "cost.gbHours": "Memory GB-hours",
  "cost.vcpuSeconds": "vCPU-seconds",
  "cost.gibSeconds": "Memory GiB-seconds",
  // Kinesis bills by the shard, a part of a stream. The next: Event Hubs' throughput units.
  "cost.shardHours": "Shard hours",
  "cost.unitHours": "Throughput unit hours",
  // Events that a stream takes in.
  "cost.events": "Events in",
  // Data sent on to readers.
  "cost.gb": "GB moved",
  "cost.tib": "TiB moved",
  // Tokens of a language model: pieces of text it reads (input) and writes (output).
  "cost.inputTokens": "Input tokens",
  "cost.outputTokens": "Output tokens",
  // What a price is for. {count} is a formatted number: "per 1,000,000". Shown after an amount: "$0.20 per 1,000,000".
  "cost.per": "per {count}",
  // A price for one of them: "$0.20 each".
  "cost.each": "each",
  // {price}: "$0.20". {unit} is cost.per or cost.each.
  "cost.price": "{price} {unit}",
  // A button. The next two are what screen readers say for it.
  "cost.addPrice": "Add price",
  // {driver} is a quantity's name ("Requests"), {name} the component's name from the person's diagram.
  "cost.addPriceFor": "Add a price for {driver}, {name}",
  // {price} is cost.price: "$0.20 per 1,000,000".
  "cost.changePriceFor": "{price}. Change the price for {driver}, {name}",
  // A text field's label. {unit}: "per 1,000,000".
  "cost.priceFor": "Price for {driver}, {unit}",
  // Under the price being typed: it applies to every component of this kind. {count} of them, two or more. {kind} is a
  // stencil's name: "AWS Lambda".
  "cost.forAll": "Used for all {count, plural, one {# {kind} component} other {# {kind} components}}",
  "cost.save": "Save",
  "cost.notANumber": "Type a number in range, such as 0.20.",
  // The person typed another currency's sign. {currency} is a code: "USD".
  "cost.wrongCurrency": "These prices are in {currency}. Type this one in {currency} too.",
  // In the place of a quantity that can't be worked out. "It" is the component.
  "cost.noTraffic": "No traffic reaches it",
  "cost.loop": "Unknown: the diagram has a loop that can't be worked out",
  // Failed messages are delivered again without end, so there's no number to give.
  "cost.neverSettles": "Unknown: failed messages come back forever",
  // Buttons, in the place of a quantity: the person has to set this first.
  "cost.needMemory": "Set memory",
  "cost.needSize": "Set message size",
  "cost.needTokens": "Set tokens per call",
  "cost.needUnits": "Set throughput units",
  // The same place where nothing can be changed: just that it isn't set.
  "cost.unsetMemory": "Memory not set",
  "cost.unsetSize": "Message size not set",
  "cost.unsetTokens": "Tokens per call not set",
  "cost.unsetUnits": "Throughput units not set",
  // Labels of number fields, in the unit given.
  "cost.memory": "Memory (MB)",
  // How many messages a function or service takes in one go, for one run.
  "cost.batch": "Messages taken at a time",
  // How much of a database's traffic is writes.
  "cost.writeShare": "Writes (% of operations)",
  "cost.inputPerCall": "Input tokens per call",
  "cost.outputPerCall": "Output tokens per call",
  "cost.messageSize": "Message size (kB)",
  "cost.throughputUnits": "Throughput units",
  // A button that shows a setting's value, when it has none.
  "cost.notSet": "Not set",
  // {setting} is one of the field labels above: "Memory (MB)".
  "cost.changeSetting": "Change {setting}",
  // Sentences about how one component's numbers were worked out. "It" is the component. "This" is its number, which counts
  // all that arrives, also what couldn't be served.
  "cost.noteOverloaded": "More arrives than it can handle. This counts all of it.",
  "cost.noteReadersBehind": "More arrives than its readers can take. This counts all of it.",
  "cost.noteAutoscaled": "Instances are what autoscaling settles at for this traffic.",
  "cost.noteScalesToZero": "It can scale to zero, so quiet hours would use less.",
  // {size} is a formatted number: "64". A vendor bills a bigger message as several.
  "cost.noteSize": "Messages are counted as {size} kB or smaller. Bigger ones would count more than once.",
  // "Here": this is a dead-letter queue, where messages that failed too often are set aside.
  "cost.noteDeadLetters": "Includes failed messages moved here.",
  "cost.noteWaits": "The time it waits for replies counts too.",
  // {time}: "100 ms".
  "cost.noteLeastTime": "Each run is billed as at least {time}.",
  // "On the way": between where the traffic starts and this component.
  "cost.noteBehind": "Something on the way gets more than it can handle. This counts all of it.",
  "cost.noteSharedThreads":
    "Consumer groups share a service's threads, so messages may pile up before it's full. This counts all of it.",
  // A circuit breaker stops calls to a service that keeps failing. Open: no calls go through.
  "cost.noteBreaker":
    "So many calls fail, time out or are too slow that a circuit breaker would open. This counts as if it stayed closed.",
  "cost.noteDown": "It's down or paused when this simulation starts. This counts it as running.",
  "cost.noteBusy":
    "Something on the way is close to its limit and may turn some away at busy moments. This counts all of it.",
  "cost.noteTimeout": "Some calls take about as long as their timeout, so this is an estimate.",
  // A run: one time a function works, from its start to its answer.
  "cost.noteTime": "Runs differ in length: some fail early, skip a call or wait for a slow one. This is an estimate.",
  "cost.noteSiblings": "When one of several calls fails, the others stop retrying. This counts all their retries.",
  "cost.noteCache": "How much the cache answers is an estimate.",
  // The factors of a multiplication that shows how a quantity was worked out:
  // "40/s × 2.628 million seconds × 1.75 attempts × 0.5 GB". {value} is the formatted number, and {count} the same number
  // to choose a plural by. Neither is always whole.
  "cost.stepRate": "{value}/s",
  "cost.stepSeconds": "{count, plural, one {{value} second} other {{value} seconds}}",
  // A month's hours.
  "cost.stepHours": "{count, plural, one {{value} hour} other {{value} hours}}",
  // How often a request is tried on average, its retries included. The next: how often a message is delivered.
  "cost.stepAttempts": "{count, plural, one {{value} attempt} other {{value} attempts}}",
  "cost.stepDeliveries": "{count, plural, one {{value} delivery} other {{value} deliveries}}",
  // The share of messages that end well: {value} is "98%".
  "cost.stepHandled": "{value} handled",
  // Divided by: how many messages one run or request takes.
  "cost.stepBatch": "{count, plural, one {{value} at a time} other {{value} at a time}}",
  // How many parts a message is billed as, one for every 64 kB or so.
  "cost.stepChunks": "{count, plural, one {{value} part} other {{value} parts}}",
  // Units of size, after a formatted number.
  "cost.stepGb": "{value} GB",
  "cost.stepGib": "{value} GiB",
  "cost.stepMb": "{value} MB",
  "cost.stepMib": "{value} MiB",
  "cost.stepKb": "{value} kB",
  // Running copies of a service. The next two: parts of a stream (Kinesis), and throughput units (Event Hubs).
  "cost.stepInstances": "{count, plural, one {# instance} other {# instances}}",
  "cost.stepShards": "{count, plural, one {# shard} other {# shards}}",
  "cost.stepUnits": "{count, plural, one {# unit} other {# units}}",
  "cost.stepVcpu": "{value} vCPU",
  "cost.stepTokens": "{count, plural, one {{value} token} other {{value} tokens}}",
  // Before such a multiplication, what it counts: messages sent, received, settled… "Settled" is Azure's word for a message
  // that's done with, "deleted" AWS's.
  "cost.termSent": "Sent",
  "cost.termReceived": "Received",
  "cost.termSettled": "Settled or deleted",
  "cost.termPublished": "Published",
  "cost.termDelivered": "Delivered",
  "cost.termDeadLettered": "Dead-lettered",
  // {name} is a component's name. The next is the same button's tooltip.
  "cost.how": "How {name} is worked out",
  "cost.howHint": "How it's worked out",
  "cost.selectHint": "Select on the canvas",
  // {own} and {shared} are currency codes: "USD", "EUR".
  "cost.otherCurrency": "Priced in {own}, so it isn't in the {shared} total.",
  // The component was another kind when its prices were typed. {kind} is a stencil's name: "AWS Lambda".
  "cost.stale": "Its own prices were typed for {kind}, so they aren't used.",
  "cost.removeStale": "Remove those prices",
  // A checkbox. "I" is the person who types.
  "cost.ownPrice": "Prices I type here are for this component only",
  "cost.useShared": "Use the shared prices",
  // A link to the vendor's price page. "This" is the component.
  "cost.source": "How the vendor bills this",
  "cost.priceList": "Price list",
  // Beside "Price list", while it's closed: "EUR, Dec 24, 2026".
  "cost.priceListSummary": "{currency}, {date}",
  "cost.currency": "Currency",
  // A date field's label: the day the prices were typed.
  "cost.typedOn": "Typed on",
  "cost.currencyHint": "Changing the currency keeps the numbers as they are. Nothing is converted.",
  "cost.clearPrices": "Remove all prices",
  "cost.copyTable": "Copy as table",
  "cost.copied": "Table copied. Paste it into a spreadsheet.",
  "cost.copyFailed": "The table wasn't copied: the browser refused. Try again.",
  // "A CDN's and Pub/Sub's": network traffic is counted for those two.
  "cost.excluded":
    "Not included: storage, network traffic (except a CDN's and Pub/Sub's), free allowances, discounts, tax and support.",
  // {count} components of the diagram, listed when it's opened.
  "cost.notCounted": "{count, plural, one {# component not counted} other {# components not counted}}",
  "cost.notCountedHere": "Not counted: there's no billing rule for this kind of component yet.",
  // "Yours to run": run by the person's team, not another company's service.
  "cost.notCountedWhy": "There's no billing rule for these yet, or they aren't yours to run.",
  // Column headings of the table that "Copy as table" copies.
  "cost.colComponent": "Component",
  // What is used: "Requests", "GB-seconds".
  "cost.colDriver": "Used",
  "cost.colQuantity": "Per month",
  "cost.colPrice": "Price",
  // How many units the price is for: "1000000".
  "cost.colPer": "For every",
  "cost.colCost": "Cost per month",

  "planning.labNoReader": "Planning: no reader",
  "planning.unsupportedRevision":
    "Unsupported planning revision. Reload Live Diagrams to open this file; its playback has not been changed.",
  "planning.formatRequired":
    "Planning documents require diagrams/v2. Remove planning to retain legacy playback, or export with a current reader.",
  "planning.unsupportedPreset":
    "Node “{id}” uses an unsupported preset revision. Reload Live Diagrams; no defaults were substituted.",
  "planning.delayInvalid": "Connection “{id}” needs a finite nonnegative networkDelayMs up to {limit, number}.",
  "planning.connections": "Connections",
  "planning.group": "Group: {name}",
  "planning.filter": "Filter: {types}",
  "planning.emits": "Emits: {type}",
  "planning.share": "Selection probability: {share}",
  "planning.requeue": "Retry: requeue; backoff {duration}",
  "planning.inplace": "Retry: hold slot; backoff {duration}",
  "planning.pool":
    "One shared pool: {replicas, plural, one {# replica} other {# replicas}} × {slots, number} slots. All inputs share it.",
  "planning.noConnections": "No consumer, publisher or caller connections.",
  "planning.analysisLimit":
    "Throughput explanation is unavailable for this diagram. Simplify the diagram or reduce its consumer groups to see it.",
  "planning.heading": "Throughput explained",
  "workspaceLive.waiting": "Waiting for the first second of traffic",
  "workspaceLive.lastTenSeconds": "Last 10 seconds",
  "workspaceLive.latency": "p50 {p50} · p95 {p95}",
  "workspaceLive.resources": "CPU {cpu}% · {replicas, plural, one {# replica} other {# replicas}}",
  "workspaceLive.outcomes": "{processed} processed · {lost} lost",
  "workspaceLive.readers": "Readers",
  "workspaceLive.reader": "{name} · {count} waiting",
  "workspaceLive.waitingLabel": "Waiting",
  "workspaceLive.failed": "Failed",
  "workspaceLive.blocked": "Blocked",
  "workspaceLive.deadLettered": "Moved to dead-letter queue",
  "workspaceLive.noFailures": "No failures, losses or rejections",
  "planning.liveLag": "Group {group} ({consumers}): {lag} waiting.",
  "planning.configured": "Configured estimate · editable assumptions",
  "planning.summary":
    "{name} handles ~{capacity} ({replicas, plural, one {# replica} other {# replicas}} × {slots, number} slots ÷ {seconds} s) and receives {offered}.",
  "planning.deviceSummary": "{name} handles ~{capacity} at its configured device size and receives {offered}.",
  "planning.instant": "{name} has no finite processing limit in this model and receives {offered}.",
  "planning.contributor": "{name}: {rate}",
  "planning.via": "{name} through {via}: {rate}",
  "planning.omittedContributors":
    "{count, plural, one {# more source omitted.} other {# more sources omitted.}} Full connections remain in Properties.",
  "planning.moreInProperties": "Full details in Properties.",
  "planning.incoming": "Traffic from {sources}",
  "planning.noTraffic": "No configured incoming traffic.",
  "planning.growth": "Waiting work grows by about {rate}.",
  "planning.target": "Chosen utilization target: {target}.",
  "planning.sizing":
    "{minimum, plural, one {# replica} other {# replicas}} at 100%; {chosen, plural, one {# replica} other {# replicas}} at the {target} target.",
  "planning.unavailable":
    "{name} is {status, select, down {down} paused {paused} other {unavailable}}. Configured demand is {offered}; processing capacity is zero until it resumes.",
  "planning.slowMotion": "Exit slow motion (Esc) first",
  "planning.apply": "Apply capacity fix",
  "planning.noReader":
    "{name} receives {rate}, but nobody reads it. Messages stay unread; increasing partitions will not add a reader.",
  "planning.noQueueReader": "{name} receives {rate}, but nobody reads it. Messages wait for a consumer.",
  "planning.addConsumer": "Add a consumer",
  "planning.observed":
    "Observed now: {throughput} completed; {waiting, number} waiting. This is the current run, separate from the configured estimate.",
  "planning.observedProcessor":
    "Observed now: Processed {processed, number}; {throughput}; In flight {inFlight, number}; {waiting, number} waiting. Current run, separate from the configured estimate.",
  "planning.observedBroker":
    "Observed now: Kept {waiting, number}; {processed, number} published. Current run, separate from the configured estimate.",
  "planning.unsettled": "Feedback demand did not settle. These estimates cannot support a capacity fix.",
  "planning.requestRate": "{rate} req/s",
  "planning.model": "Planning model",
  "planning.legacy": "Legacy playback. Upgrade explicitly to pin today's defaults; opening a file never upgrades it.",
  "planning.deliveryExportLoss":
    "Brokers drop failed messages after their last delivery instead of keeping them in a built-in dead-letter queue or redelivering them.",
  "planning.current":
    "Planning revision p1. Lesson values are assumptions; store slots and physical delay are metadata until their model ships.",
  "planning.preview": "Preview model upgrade",
  "planning.upgradeNode": "{name}: {before} → {after}",
  "planning.unlimited": "no modeled limit",
  "planning.upgrade": "Upgrade and pin defaults",
  "planning.legacyPreview": "Preview legacy export",
  "planning.losses": "Legacy export removes: {fields}. Pinned numeric values remain; P1 playback is preserved.",
  // These three stand in the list in planning.losses, among the names of the fields that go.
  "planning.lostWaits": "requests hold caller threads",
  "planning.lostResilience": "retries, circuit breakers and queue limits stop running",
  "planning.lostDelivery":
    "brokers drop failed messages after their last delivery instead of following their vendor's policy",
  "planning.downloadLegacy": "Download legacy file",
  "planning.loading": "Loading throughput explanation…",
  "planning.loadFailed": "The explanation could not be downloaded.",
  "planning.retry": "Retry",
  "live.sourceRateLimit":
    "Continuous traffic needs a higher sampling scale for these source rates. Open Inputs and increase Messages per dot, or lower the source rates.",
  "live.sourceVolumeLimit": "Continuous traffic reached its 200,000 sampled-message budget. Restart to continue.",
  "common.close": "Close",
  "common.cancel": "Cancel",
  "common.retry": "Retry",
  "common.tryAgain": "Try again",
  "common.loading": "Loading…",
  "common.done": "Done",
  "format.rate": "{rate} msg/s",
  "topbar.views": "View",
  "topbar.diagram": "Diagram",
  "topbar.stencils": "Stencils",
  "topbar.yourDiagrams": "Your diagrams",
  "topbar.examples": "Examples",
  "topbar.present": "Present",
  "topbar.presentTitle": "Present: the diagram alone, for meetings (Esc to leave)",
  "topbar.lightTheme": "Light theme",
  "topbar.darkTheme": "Dark theme",
  "view.menu": "View options",
  "view.button": "View",
  "view.buttonTitle": "Node and edge style, and overlays",
  "view.nodes": "Nodes",
  "view.edges": "Edges",
  "view.overlays": "Overlays",
  "view.node.card": "Card",
  "view.node.compact": "Compact",
  "view.node.iconOnly": "Icon",
  "view.edge.smoothstep": "Orthogonal",
  "view.edge.bezier": "Bezier",
  "view.edge.straight": "Straight",
  // View menu: the heat map, and the list of likely problems.
  "view.capacity": "Show capacity",
  "view.capacityDesc": "Colour services by how busy they are",
  "view.checksDesc": "Likely design problems, with fixes",
  "view.dependencies": "Show dependencies",
  "view.dependenciesDesc": "Config, secret, identity and other dotted edges",
  "view.language": "Language…",
  "file.menu": "File",
  "file.buttonTitle": "Save, open, export and share",
  "file.new": "New diagram",
  "file.library": "Your diagrams…",
  "file.libraryCount": "{count, plural, other {# kept in this browser}}",
  "file.libraryEmpty": "Rename, duplicate or delete your diagrams",
  "file.open": "Open…",
  "file.openDesc": ".diagram.json, draw.io or Mermaid",
  "file.openFrom": "Open from",
  "file.importFrom": "Import from",
  "file.pasteText": "Paste text…",
  "file.pasteTextDesc": "JSON, draw.io XML or Mermaid",
  "file.shareLink": "Share link…",
  // Brings the open diagram up to date with a newer export of recorded requests ("traces") of the same system.
  "file.newerTraces": "Newer traces…",
  "file.newerTracesDesc": "See what changed in this system",
  "file.dropNote": "Or drop a file anywhere on the page.",
  "file.save": "Save",
  "file.saveToDevice": "Save to this device…",
  "file.download": "Download file",
  "file.saveDestination": "To {name}",
  "file.saveDestinationIn": "To {provider}: {name}",
  "file.saveDescSynced": "Works in synced cloud folders",
  "file.saveTo": "Save to",
  "file.downloadsFile": "Downloads the file",
  "file.offForPrivate": "Off for private diagrams",
  "file.savesNewCopy": "Saves a new copy",
  "file.saveAs": "Save as…",
  "file.share": "Share…",
  // Downloads the diagram as a file that leaves out the review comments people wrote on it.
  "file.saveWithoutComments": "Download file without comments",
  "file.shareDescLimited": "Files, or an embed your app supplies",
  "file.shareDesc": "Files, embeds and links, safest first",
  "file.privacy": "Privacy",
  "file.privacyDesc": "This diagram is private",
  "file.exportPng": "Export PNG",
  // A submenu: the open diagram's earlier versions, kept in this browser.
  "file.versions": "Versions",
  "file.versionHistory": "Version history…",
  "file.versionHistoryTitle": "Version history",
  "file.saveVersion": "Save a version…",
  // Opens a full-screen view of what differs between the open diagram and another version of it.
  "file.compare": "Compare versions…",
  "file.compareDesc": "See what was added, removed or changed",
  "file.compareTitle": "Compare versions",
  "file.exportAs": "Export as",
  "storage.thisDevice": "This device",
  "storage.thisDeviceMore": "This device…",
  "storage.thisDeviceInSentence": "this device",
  "status.savedTo": "Saved to {where} · {ago}",
  "status.openedFrom": "Opened from {where}",
  "status.title": "{name}. {keys} saves here again.",
  "shared.title": "Opened from a share link. Your edits stay in this browser.",
  "shared.chip": "Shared",
  "shared.keepTitle": "Keep a copy in Your diagrams",
  "shared.keep": "Save a copy",
  "privacy.diagram": "Private diagram",
  "privacy.diagramAlways": "Always private: it comes from a local-only example",
  "privacy.diagramDesc": "No share links, cloud saves or AI",
  "privacy.newDiagrams": "New diagrams are private",
  "privacy.newDiagramsDesc": "Diagrams you start or bring in from this device",
  "privacy.note": "To share a private diagram, export Interactive HTML.",
  "privacy.clear": "Clear everything on this device…",
  "export.file": "Diagram file",
  "export.image": "Image…",
  "export.imageDesc": "PNG or SVG, size and background",
  "export.narrationHint": "Recordings capture Live narration; SVG exports don't include it.",
  "collab.selfHostGuide": "Self-hosting guide",
  "inspector.rateLimit": "Rate limit",
  "inspector.rateLimitHint": "Requests per second. Clear to remove the local quota.",
  "admission.quotaLimit": "This API already has 32 quotas. Remove a quota before adding a local rate limit.",
  "gallery.inlineRateLimitSummary": "A partner's traffic meets an editable request quota",
  "export.html": "Interactive HTML…",
  // A document for a design review, made of what the app found out about the diagram.
  "export.report": "Review report…",
  // Turns a saved simulation into a script for k6, a load testing tool. "k6" is its name.
  "export.loadTest": "Load test with k6…",
  "export.mermaidFile": "Mermaid file",
  "export.copyMermaid": "Copy as Mermaid",
  "present.exit": "Exit presentation",
  "present.fullScreen": "Full screen",
  "present.exitFullScreen": "Exit full screen",
  "present.fullScreenKey": "Full screen ({key})",
  "present.exitFullScreenKey": "Exit full screen ({key})",
  "start.title": "Draw a system, then watch messages flow through it",
  "start.ledeRecent": "Pick up where you left off, open an example, or start from a blank canvas.",
  "start.lede": "Open an example to explore, or start from a blank canvas.",
  "start.yourDiagrams": "Your diagrams",
  "start.all": "{count, plural, other {All #}}",
  "start.examples": "Examples",
  "start.featured": "Featured examples",
  "start.importHint": "Drop a Compose, Kubernetes, AsyncAPI, Terraform or trace file here.",
  "start.blank": "Start blank",
  "start.open": "Open a file…",
  "start.opens":
    "Opens diagram files, draw.io and Mermaid. You can also drop a file anywhere, or <paste>paste text</paste>.",
  "start.about": "<b>Live Diagrams</b> is a free, open-source diagram tool that runs in your browser.",
  "start.privacy": "Privacy",
  "start.terms": "Terms",
  "start.exampleFailed": "Couldn't load that example. Check your connection and try again, or reload the app.",
  "start.openFailed": "Couldn't open it. {error}",
  // Said by screen readers while an example downloads.
  "start.loadingExample": "Loading {name}…",
  "start.recentDetail": "{count, plural, one {# node} other {# nodes}} · edited {ago}",
  "share.title": "Share",
  "share.subtitle": "Safest first. Each says who can open what it makes.",
  "share.ways": "Ways to share",
  "share.html": "Interactive HTML…",
  "share.htmlDesc": "Anyone who has this file can open it. A password is optional.",
  "share.file": "Diagram file",
  "share.fileDesc": "Anyone who has this file can open and edit it.",
  // The same, for a diagram with review comments, and the row after it.
  "share.fileDescComments": "Anyone who has this file can open and edit it, and read its comments.",
  "share.fileWithoutComments": "Diagram file without comments",
  "share.fileWithoutCommentsDesc": "For people who shouldn't read what your team wrote on it.",
  "share.embed": "Embed in your app…",
  "share.embedDesc": "Your app supplies it (private): the diagram never leaves your app.",
  "share.password": "Link with password…",
  "share.passwordDesc": "Only people with the password can open it.",
  "share.editTogether": "Edit together…",
  "share.editTogetherDesc": "Anyone with the link can ask to join; you let them in. Leaving doesn't close the room.",
  "share.privateOffRooms": "Links, rooms and public embeds are off for a private diagram.",
  "share.privateOff": "Links and public embeds are off for a private diagram.",
  "share.makeNotPrivate": "Make it not private…",
  "share.alwaysPrivate": "Links and public embeds are off: this diagram is always private.",
  "share.public": "<b>Public link or embed</b> · anyone with the link can open it",
  "share.link": "Share link…",
  "share.linkDesc": "<b>Public:</b> anyone with the link can open it.",
  "share.embedPublic": "Embed on a public page…",
  "share.embedPublicDesc": "<b>Public:</b> anyone who can see the page can open it.",
  "privateDialog.title": "Private diagram",
  "privateDialog.subtitle": "It stays on this device. To share it, export Interactive HTML or the diagram file.",
  "privateDialog.more": "How privacy works",
  "privateDialog.turnOff": "Make not private",
  "privateDialog.keep": "Keep private",
  "privateDialog.noLinks": "No share links; embeds only where your own app supplies it",
  "privateDialog.noCloud": "No saves to cloud storage",
  "privateDialog.noAi": "No AI: agents, Copy for AI and copied prompts can't read it",
  "privateDialog.after": "Made not private, it can be shared, saved to the cloud and read by AI again.",
  "clear.title": "Clear everything on this device?",
  "clear.loadingTitle": "Clear everything",
  "clear.subtitle": "Live Diagrams forgets everything it keeps in this browser, then starts over.",
  "clear.confirm": "Clear everything",
  // Earlier versions: the version history of diagrams.
  "clear.failed":
    "Room copies or earlier versions kept on this device couldn't be cleared (the browser refused). Try again, or clear this site's data in the browser's settings.",
  "clear.reload": "Reload page",
  "clear.failedTitle": "Couldn't clear everything",
  "clear.restCleared": "Everything else was cleared.",
  "clear.diagrams": "Every diagram in Your diagrams, private ones included, and your edits to examples",
  "clear.versions": "Their earlier versions, the ones you named too",
  "clear.links": "A diagram opened from a link, AI conversations, and where files were saved",
  "clear.settings": "Your settings, the language included",
  "clear.stays":
    "Files you saved or exported, and copies in Google Drive, OneDrive or Dropbox, stay where they are. This can't be undone. Other tabs of Live Diagrams start over too.",
  "language.title": "Language",
  "language.subtitle": "For menus, dialogs and messages. Your diagrams stay as you wrote them.",
  "language.browser": "Browser default",
  "language.browserDesc": "Now {language}",
  "language.search": "Search languages",
  "language.none": "No language matches “{query}”.",
  "language.failed": "Couldn't download {language}. Check your connection and try again.",
  "language.machine":
    "Translated by machine. Something reads wrong? <link>Suggest a better translation</link> on GitHub.",
  "language.palette": "Language…",
  "language.paletteKeywords": "language translation",
  "shortcuts.title": "Keyboard shortcuts",
  "shortcuts.footer": "Live Diagrams is free and open source, and your diagrams stay in your browser.",
  "shortcuts.privacy": "Privacy",
  "shortcuts.group.edit": "Edit",
  "shortcuts.group.clipboard": "Clipboard",
  "shortcuts.group.selection": "Selection",
  "shortcuts.group.view": "View",
  "shortcuts.group.help": "Help",
  "shortcuts.group.text": "Editing text",
  "shortcuts.group.file": "File",
  "shortcuts.group.live": "Live and presenting",
  "shortcuts.group.ai": "AI panel",
  "shortcuts.group.mouse": "Mouse",
  "shortcuts.undo": "Undo",
  "shortcuts.redo": "Redo",
  "shortcuts.rename": "Rename the selection, or edit its text",
  "shortcuts.delete": "Delete selection",
  "shortcuts.duplicate": "Duplicate selection",
  "shortcuts.group": "Add a boundary around the selection",
  "shortcuts.addText": "Add text at the pointer",
  "shortcuts.addComment": "Comment on the selection, or at the pointer",
  "shortcuts.addNext": "Next node that way, connected",
  "shortcuts.cloneNext": "A copy that way, connected",
  "shortcuts.copy": "Copy",
  "shortcuts.cut": "Cut",
  "shortcuts.paste": "Paste",
  "shortcuts.selectAll": "Select all",
  "shortcuts.nudge": "Nudge to the next grid line (Snapping off: 1 px)",
  "shortcuts.nudgeFar": "Nudge 50 px (Snapping off: 10 px)",
  "shortcuts.selectNext": "Next node, in reading order",
  "shortcuts.selectPrev": "Previous node",
  "shortcuts.selectToward": "Nearest node that way",
  "shortcuts.selectEdgeOut": "The node's next outgoing edge",
  "shortcuts.selectEdgeIn": "The node's next incoming edge",
  "shortcuts.escape": "Close menus, clear selection, close Checks, then leave live view",
  "shortcuts.fitView": "Fit diagram to view",
  "shortcuts.zoomSelection": "Zoom to selection",
  "shortcuts.zoom100": "Zoom to 100%",
  "shortcuts.commandPalette": "Command palette: run an action, find a node, add a stencil",
  "shortcuts.shortcuts": "Show keyboard shortcuts",
  "shortcuts.text.doneEnter": "Done, back to the canvas (a text or note: new line)",
  "shortcuts.text.nextField": "Next field (Label, then Subtitle)",
  "shortcuts.text.doneEsc": "Done, back to the canvas; {undo} takes it back",
  "shortcuts.text.modEnter": "Save a text or note",
  "shortcuts.file.open": "Open a file from this device",
  "shortcuts.file.save": "Save (back to where the diagram came from)",
  "shortcuts.file.saveAs": "Save to this device as a new file",
  "shortcuts.ai.panel": "Show the AI panel and focus it; from inside it, hide it",
  "shortcuts.ai.dictate": "Dictate in Advanced, or stop dictating",
  "shortcuts.ai.apply": "Apply the reply pasted in Advanced",
  "shortcuts.ai.esc": "Stop dictating, then back to the canvas",
  "shortcuts.mouse.rightClick": "Right-click",
  "shortcuts.mouse.rightClick.does": "Context menu for the canvas, a node, an edge or a boundary",
  "shortcuts.mouse.doubleCanvas": "Double-click canvas",
  "shortcuts.mouse.doubleCanvas.does": "Quick-add a stencil at the cursor",
  "shortcuts.mouse.doubleRename": "Double-click a node, edge or boundary",
  "shortcuts.mouse.doubleProperties.does": "Rename in the inspector, name selected; nodes in Live open Properties",
  "shortcuts.mouse.doubleText": "Double-click a text, note or zone",
  "shortcuts.mouse.doubleText.does": "Edit its text in place",
  "shortcuts.mouse.drag": "Drag on the canvas",
  "shortcuts.mouse.drag.does": "Select what the box touches; {shift} adds",
  "shortcuts.mouse.modDrag": "{ctrl} / ⌘ + drag on the canvas",
  "shortcuts.mouse.modDrag.does": "Select only what's inside",
  "shortcuts.mouse.modClick": "{shift} / {ctrl} / ⌘ + click",
  "shortcuts.mouse.modClick.does": "Add to or take from the selection",
  "shortcuts.mouse.scroll": "Scroll, two-finger swipe",
  "shortcuts.mouse.scroll.does": "Pan ({shift} + scroll: sideways)",
  "shortcuts.mouse.zoom": "{ctrl} / ⌘ + scroll, pinch",
  "shortcuts.mouse.zoom.does": "Zoom",
  "shortcuts.mouse.pan": "{space} + drag, middle-drag",
  "shortcuts.mouse.pan.does": "Pan from anywhere",
  "shortcuts.mouse.handle": "Drag from a dot",
  "shortcuts.mouse.handle.does": "Connect: attach to a dot, let a node choose, or add on empty canvas",
  "shortcuts.mouse.plus": "Click a selected node's +",
  "shortcuts.mouse.plus.does": "Add the next node, connected",
  "edge.shape.drag": "Drag to shape this line ({modifier}: no snapping)",
  "edge.shape.vertical": "Segment {index} of {count}, vertical. Left and right move it.",
  "edge.shape.horizontal": "Segment {index} of {count}, horizontal. Up and down move it.",
  "edge.shape.useHorizontal": "Use ← → to move a vertical segment.",
  "edge.shape.useVertical": "Use ↑ ↓ to move a horizontal segment.",
  "edge.shape.moved": "Moved {direction, select, right {right} left {left} up {up} other {down}} {distance} px.",
  "edge.shape.selectionReset": "Segment selection reset",
  "edge.shape.reset": "Route reset; automatic.",
  "shortcuts.segmentPrev": "Previous segment of the selected line",
  "shortcuts.segmentNext": "Next segment of the selected line",
  "shortcuts.segmentNudge": "On a selected line: move the segment across its direction (Shift: 50 px)",
  "shortcuts.mouse.shape": "Drag a selected line",
  "shortcuts.mouse.shape.does": "Move that segment; an end adds a jog ({modifier}: no snapping)",
  "shortcuts.mouse.merge": "Line up neighbouring segments",
  "shortcuts.mouse.merge.does": "Remove those bends",
  "shortcuts.mouse.resetRoute": "Route ▸ Reset route",
  "shortcuts.mouse.resetRoute.does": "Back to automatic routing",
  "shortcuts.mouse.edgeEnd": "Drag a selected edge's end",
  "shortcuts.mouse.edgeEnd.does": "Attach that end to a dot or another node",
  "shortcuts.mouse.insert": "Hold a node or stencil on an edge",
  "shortcuts.mouse.insert.does": "Drop to insert it there",
  "shortcuts.mouse.dragNode": "Drag a node",
  "shortcuts.mouse.dragNode.does": "Lines up with others and equal gaps",
  "shortcuts.mouse.freePlatform": "{modifier} while dragging",
  "shortcuts.mouse.free.does": "Move freely, no snapping",
  "shortcuts.mouse.altDrag": "{alt} + drag",
  "shortcuts.mouse.altDrag.does": "Duplicate",
  "shortcuts.mouse.boundary": "Drag a node across a boundary's edge",
  "shortcuts.mouse.boundary.does": "Join it (lit) or leave it (dashed)",
  "shortcuts.mouse.resize": "Drag a boundary's corner",
  "shortcuts.mouse.resize.does": "Resize; takes in what's now inside",
  "cloud.operationFailed":
    "{value0, select, read_the_file_details {Couldn't read the file details on {provider} ({value1}{value2}).} download_the_file {Couldn't download the file on {provider} ({value1}{value2}).} save_the_file {Couldn't save the file on {provider} ({value1}{value2}).} update_the_file {Couldn't update the file on {provider} ({value1}{value2}).} list_your_diagrams {Couldn't list your diagrams on {provider} ({value1}{value2}).} read_the_file {Couldn't read the file on {provider} ({value1}{value2}).} other {Couldn't complete the file operation on {provider} ({value1}{value2}).}}",
  "cloud.signInExpired":
    "{action, select, read_the_file_details {{provider} sign-in expired while trying to read the file details. Please try again.} download_the_file {{provider} sign-in expired while trying to download the file. Please try again.} save_the_file {{provider} sign-in expired while trying to save the file. Please try again.} update_the_file {{provider} sign-in expired while trying to update the file. Please try again.} list_your_diagrams {{provider} sign-in expired while trying to list your diagrams. Please try again.} read_the_file {{provider} sign-in expired while trying to read the file. Please try again.} other {{provider} sign-in expired while trying to complete the file operation. Please try again.}}",
  "cloud.fileChanged":
    "{action, select, read_the_file_details {The file changed in {provider} while trying to read the file details. Try again.} download_the_file {The file changed in {provider} while trying to download the file. Try again.} save_the_file {The file changed in {provider} while trying to save the file. Try again.} update_the_file {The file changed in {provider} while trying to update the file. Try again.} list_your_diagrams {The file changed in {provider} while trying to list your diagrams. Try again.} read_the_file {The file changed in {provider} while trying to read the file. Try again.} other {The file changed in {provider} while trying to complete the file operation. Try again.}}",
  "cloud.busy": "{provider} is busy right now ({status}). Try again in a moment.",
  "cloud.storageFull": "Your {provider} is full, so the file couldn't be saved.",
  "cloud.fileMissing": "That {provider} file no longer exists, or it was moved out of the app folder.",
  "ai.theBrowserDidnTAllowCopyingTry": "The browser didn't allow copying. Try again.",
  "ai.theReplyDidnTChangeAnything": "The reply didn't change anything.",
  "ai.checkTheRequestOrAskYourAI": "Check the request, or ask your AI again.",
  "ai.eGWhereCouldThisFailUnder": "e.g. Where could this fail under load?",
  "ai.eGAKafkaTopicOrdersCreated":
    "e.g. A Kafka topic orders.created consumed by a .NET service billing-worker that writes to Postgres",
  "ai.eGAStormOf100New": "e.g. A storm of 100 new members at 9am, then the payment API fails",
  "ai.checkingReply": "Checking reply…",
  "ai.aWholeDiagramItReplacesThisOne": "A whole diagram: it replaces this one",
  "ai.advanced": "Advanced",
  "ai.copyAndPasteWithAnyChatbot": "Copy and paste with any chatbot",
  "ai.whatToDo": "What to do",
  "ai.simulate": "Simulate",
  "ai.change": "Change",
  "ai.explain": "Explain",
  "ai.describeTheDiagram": "Describe the diagram",
  "ai.describeWhatYouWant": "Describe what you want",
  "ai.copied": "Copied",
  "ai.copyPrompt": "Copy prompt",
  "ai.offForThisPrivateDiagram": "Off for this private diagram.",
  "ai.yourAIAnswersInItsOwnChat": "Your AI answers in its own chat; nothing to paste back.",
  "ai.pasteItIntoAnyChatbotThenIts": "Paste it into any chatbot, then its reply below.",
  "ai.pasteTheReply": "Paste the reply",
  "ai.apply": " Apply",
  "ai.thisStencilChoiceIsStaleItsNode": "This stencil choice is stale: its node changed since.",
  "ai.somethingChangedSinceThisTurnUseRevert": "Something changed since this turn. Use Revert to here instead.",
  "ai.conversationCleared": "Conversation cleared.",
  "ai.undo": "Undo",
  "ai.aI": "AI",
  "ai.whatAIAgentsChangedInThisDiagram": "What AI agents changed in this diagram",
  "ai.clearConversation": "Clear conversation",
  "ai.hideTheAIPanel": "Hide the AI panel",
  "ai.agentsCopyForAIAndCopiedPrompts": "Agents, Copy for AI and copied prompts can't read it.",
  "ai.allowTheOnDeviceModelStaysOn": "Allow the on-device model (stays on this device)",
  "ai.conversation": "Conversation",
  "ai.aIIsOffForThisDiagram": "AI is off for this diagram",
  "ai.changeThisDiagramWithAI": "Change this diagram with AI",
  "ai.howToUseAIHere": "How to use AI here",
  "ai.resizeTheAIPanel": "Resize the AI panel",
  "ai.editedTheDiagram": "Edited the diagram",
  "ai.setASimulation": "Set a simulation",
  "ai.startedANewDiagram": "Started a new diagram",
  "ai.onThisDeviceChromeSBuiltIn": " On this device · Chrome's built-in model",
  "ai.undone": "Undone",
  "ai.undoThisChange": " Undo this change",
  "ai.restoreTheDiagramAsItWasAfter": "Restore the diagram as it was after this change (one undo step)",
  "ai.revertToHere": " Revert to here",
  // Opens the version comparison for this one change.
  "ai.seeWhatChanged": " See what changed",
  // The two versions compared then: the diagram's title, before and after that change.
  "ai.versionBefore": "{title} (before this change)",
  "ai.versionAfter": "{title} (after this change)",
  "ai.close": "Close",
  "ai.retry": "Retry",
  "ai.aIPanel": "AI panel",
  "ai.copyForAI": "Copy for AI",
  "ai.private": "Private",
  "ai.buildWithAI": "Build with AI…",
  "ai.aGuess": "a guess",
  "ai.notSure": "not sure",
  "ai.nothingWasApplied": "Nothing was applied.",
  "ai.didYouMeanOneOfThesePick": "Did you mean one of these? Pick one to apply.",
  "ai.elementsItCouldMean": "Elements it could mean:",
  "ai.copyFixUpPrompt": "Copy fix-up prompt",
  "ai.yourAICorrectsItsReplyPasteIt": "Your AI corrects its reply; paste it back below.",
  "ai.tryTheOnDeviceModel": "Try the on-device model",
  "ai.chromeSBuiltInModelOnThis": "Chrome's built-in model, on this device: a request box at the panel's foot.",
  "ai.waysToUseAIHere": "Ways to use AI here",
  "ai.yourBrowserSAIAssistant": "Your browser's AI assistant",
  "ai.copyExampleRequest": "Copy example request",
  "ai.yourCodingAgent": "Your coding agent",
  "ai.claudeCodeCodexOrTheClaudeApps":
    "Claude Code, Codex or the Claude apps: install the Live Diagrams skill, then ask it to diagram something. It replies with an HTML file, the diagram file or a link.",
  "ai.installTheSkill": "Install the skill",
  "ai.anyChatbot": "Any chatbot",
  "ai.copyAPromptFromAdvancedThenPaste": "Copy a prompt from Advanced, then paste the reply.",
  "ai.openAdvanced": "Open Advanced",
  "ai.whatAgentsCanDoHere": "What agents can do here",
  "ai.editingToolsComeBackWhenYouGo": "Editing tools come back when you go back to editing.",
  "ai.yourBrowserSAssistantMustSupportWebMCP": "Your browser's assistant must support WebMCP to use them.",
  "ai.stopDictating": "Stop dictating",
  "ai.dictate": "Dictate",
  "ai.allowTheMicrophoneIfYourBrowserAsks": "Allow the microphone if your browser asks…",
  "ai.thinking": "Thinking…",
  "ai.checkingAndTryingAgain": "Checking and trying again…",
  "ai.applying": "Applying…",
  "ai.aIIsOffForThisLocalOnly": "AI is off for this local-only diagram",
  "ai.backToEditingToChangeTheDiagram": "Back to editing to change the diagram",
  "ai.describeAChange": "Describe a change…",
  "ai.onDeviceModel": "On-device model",
  "ai.downloadTheOnDeviceModel": " Download the on-device model",
  "ai.downloadProgress": "Download progress",
  "ai.oneTimeDownloadFromChromeItThen": "One-time download from Chrome. It then runs on this device.",
  "ai.describeAChange2": "Describe a change",
  "ai.runsOnThisDeviceWithChromeS": "Runs on this device with Chrome's built-in model",
  "ai.stop": " Stop",
  "ai.send": "Send",
  "ai.theMicrophoneIsBlockedAllowItFrom":
    "The microphone is blocked. Allow it from the icon in the address bar, then try again.",
  "ai.noMicrophoneWasFoundPlugOneIn": "No microphone was found. Plug one in, or type instead.",
  "ai.didnTCatchThatStillListening": "Didn't catch that. Still listening…",
  "ai.theSpeechServiceCouldnTBeReached":
    "The speech service couldn't be reached. Check your connection, or type instead.",
  "ai.dictationDoesnTSupportYourBrowserS": "Dictation doesn't support your browser's language yet. Type instead.",
  "ai.dictationStoppedUnexpectedlyTryAgain": "Dictation stopped unexpectedly. Try again.",
  "ai.dictationIsOffHereThisBrowserWould":
    "Dictation is off here: this browser would send your voice to its speech service, and this diagram is private.",
  "ai.dictationKeepsStoppingTryAgainInA": "Dictation keeps stopping. Try again in a moment.",
  "ai.couldnTApplyThatTryRephrasing": "Couldn't apply that. Try rephrasing.",
  "ai.theDiagramChangedWhileTheModelWas": "The diagram changed while the model was thinking. Send it again.",
  "ai.thisDiagramIsTooBigForThe":
    "This diagram is too big for the on-device model. Select the part to change and try again.",
  "ai.theOnDeviceModelTookTooLong":
    "The on-device model took too long to answer. Try again, or ask for a smaller change.",
  "ai.aIIsOffForThisLocalOnly2": "AI is off for this local-only diagram.",
  "ai.exampleChange": "e.g. Add a dead-letter queue after {name}",
  "ai.firstService": "the first service",
  "ai.opsReady": "{count, plural, one {{count} op ready} other {{count} ops ready}}",
  "ai.simulationReady": "Simulation “{title}” ready",
  "ai.applyKeys": "{keys} applies · one undo step",
  "ai.stencilChanged": "{label} is now {stencil}",
  "ai.revertFailed": "Couldn't revert. {error}",
  "ai.reverted": "Reverted to “{label}”",
  "ai.hideKeys": "Hide the AI panel ({keys})",
  "ai.localOnlyNotice":
    "Local-only diagrams are excluded from AI. Their contents cannot be described, edited or shared through AI tools.",
  "ai.privateOff": "AI is off for this private diagram",
  "ai.emptyType":
    "Type a change below, or ask an AI agent. Each change appears here, and you can undo or revert any of them.",
  "ai.emptyAgent": "Ask an AI agent to change it. Each change appears here, and you can undo or revert any of them.",
  "ai.emptyDevice":
    "Type a change below: Chrome's built-in model makes it on this device, and each change appears here, with Undo. AI agents and copied prompts are turned off here.",
  "ai.emptyDeviceOff":
    "Chrome's built-in model, which runs on this device, is turned off. Turn it on below. AI agents and copied prompts are turned off here.",
  "ai.emptyDeviceUnavailable":
    "Chrome's built-in model, which runs on this device, isn't available in this browser. AI agents and copied prompts are turned off here.",
  "ai.agentChange": " Agent · {change}",
  "ai.changedDiagram": "Changed the diagram",
  "ai.thisChange": "this change",
  "ai.choiceFor": "for “{kind}”",
  "ai.otherStencils": "Other stencils for {kind}",
  "ai.useStencilVendor": "Use {label} ({vendor})",
  "ai.useStencil": "Use {label}",
  "ai.operationIndex": "Op {index} of {count, plural, one {{count}} other {{count}}}:",
  "ai.askExample": "Ask it, e.g. “<example>{request}</example>”.",
  "ai.exampleUndo": " Its changes appear here, with Undo.",
  "ai.privateNotice":
    "Private diagrams are excluded from AI. Their contents cannot be described, edited or shared through AI tools.",
  "ai.privateToolsOff": "The page's tools are off for this private diagram.",
  "ai.localToolsOff": "The page's tools are off for this local-only diagram.",
  "ai.publishedTools":
    "This page publishes {count, plural, one {{count} tools} other {{count} tools}} for AI agents in this browser (WebMCP).",
  "ai.agentRequestHint": "Your browser's assistant must support WebMCP to use them. Type your request there, not here.",
  "ai.noWebMCP": "No WebMCP in this browser. Agents that drive pages can read <link>llms.txt</link>.",
  "ai.listeningLocal": "Listening on this device…",
  "ai.listeningService": "Listening…",
  "ai.downloadFailed": "The model didn't download. {error}",
  "ai.downloadPercent": "Downloading the on-device model… {percent}%",
  "ai.selected": "{count, plural, one {{count} selected} other {{count} selected}}",
  "ai.dictationService": "Dictation: {notice}",
  "ai.speechGoogle": "What you say may be sent to Google's speech service.",
  "ai.speechMicrosoft": "What you say may be sent to Microsoft's speech service.",
  "ai.speechApple": "What you say may be sent to Apple's speech service.",
  "ai.speechBrowser": "What you say may be sent to your browser's speech service.",
  "ai.appliedSummary": "AI: {summary}",
  "ai.privateOffPeriod": "AI is off for this private diagram.",
  "ai.copiedElement": "Copied “{label}” for your AI. Paste it into your request.",
  "ai.copiedElements":
    "Copied {count, plural, one {{count} elements} other {{count} elements}} for your AI. Paste it into your request.",
  "ai.tool.describeDiagram": "Reads the diagram: its nodes, connections, boundaries and simulations.",
  "ai.tool.checkDiagram": "Finds likely design problems, like lost messages or overload, and their fixes.",
  "ai.tool.rankOutages": "Finds which outage would do the most harm, by playing each one.",
  "ai.tool.findStencils": "Searches the stencils for the right icon.",
  "ai.tool.editDiagram": "Adds, connects, changes or removes things, as one undo step.",
  "ai.tool.setSimulation": "Adds or replaces a simulation: traffic, failures and expectations.",
  "ai.tool.newDiagram": "Starts a new diagram; this one stays in Your diagrams.",
  "ai.tool.getShareLink": "Makes a link that opens this diagram.",
  "ai.panelKeys": "AI panel ({keys})",
  "ai.unseen": "AI panel, {count, plural, one {{count} new change} other {{count} new changes}}",
  "ai.loadFailed": "Part of the app couldn't be downloaded. Check your connection and try again.",
  "keys.ctrl": "Ctrl",
  "keys.shift": "Shift",
  "keys.alt": "Alt",
  "keys.delete": "Del",
  "keys.backspace": "Backspace",
  "keys.escape": "Esc",
  "keys.enter": "Enter",
  "keys.tab": "Tab",
  "keys.space": "Space",
  "keys.drag": "Drag",
  "shortcuts.live.toggle": "Go live / back to editing",
  "shortcuts.live.pan": "Pan the canvas",
  "shortcuts.live.capacity": "Show capacity: colour services by how busy they are",
  "shortcuts.live.play": "Play or pause; continue after a note",
  "shortcuts.live.step": "Slow motion: step back or on, hop by hop",
  "shortcuts.live.present": "Presenting: full screen, or back",
  "shortcuts.live.leave": "Leave full screen, slow motion, presentation, then live view",
  // Canvas menus, command palette, stencil library and editing feedback.
  "menu.recentlyUsed": "Recently used",
  "menu.leftEdges": "Left edges",
  "menu.horizontalCentres": "Horizontal centres",
  "menu.rightEdges": "Right edges",
  "menu.topEdges": "Top edges",
  "menu.verticalMiddles": "Vertical middles",
  "menu.bottomEdges": "Bottom edges",
  "menu.auto": "Auto",
  "menu.followsLayout": "follows layout",
  "menu.shape": "Shape",
  "menu.addNodeHere": "Add node here",
  "menu.annotate": "Annotate",
  // Starts a review comment on the thing that was right-clicked, or what's selected. A verb.
  "menu.comment": "Comment",
  "menu.commentHere": "Comment here",
  // The same row when the thing has {count} open comments: it shows them.
  "menu.comments": "{count, plural, one {# comment} other {# comments}}",
  // Ctrl+K: opens the list of all review comments.
  "menu.showComments": "Show all comments",
  "menu.pasteHere": "Paste here",
  "menu.autoLayout": "Auto-layout",
  "menu.fitView": "Fit view",
  "menu.selectSomethingFirst": "Select something first",
  "menu.capacity": "Capacity",
  // Opens a dialog that turns a file of times and requests into the traffic of a simulation.
  "menu.csvTraffic": "Traffic from a CSV file…",
  // Commands: play the diagram's saved simulations for Checks, and why there's nothing to check on an empty canvas.
  "menu.runSimulations": "Run simulations",
  "menu.stopSimulations": "Stop simulations",
  "menu.nothingToCheck": "Add something to check first",
  // Commands: which outage does the most harm, ranked in Checks; then for one component or boundary, and for one
  // connection (its messages stop getting through). Keep them short: they are menu items.
  "menu.whatBreaksDown": "What breaks if this goes down?",
  "menu.whatBreaksCut": "What breaks if this is cut?",
  // A command, a link in Checks, and the title of the view it opens: something in a copy of the diagram is made to go
  // wrong, and the person finds out what.
  "menu.practise": "Practise an outage",
  "menu.dependencies": "Dependencies",
  "menu.diagramProperties": "Diagram properties",
  "menu.editSubtitle": "Edit subtitle",
  "menu.changeStencil": "Change stencil",
  "menu.connectTo": "Connect to",
  "menu.searchNodes": "Search nodes",
  "menu.properties": "Properties",
  "menu.selectSimilar": "Select similar",
  "menu.bringToFront": "Bring to front",
  "menu.sendToBack": "Send to back",
  "menu.editLabel": "Edit label",
  "menu.reconnect": "Reconnect",
  "menu.from": "From",
  "menu.to": "To",
  "menu.insertNode": "Insert node",
  "menu.reverseDirection": "Reverse direction",
  "menu.deadLetterPath": "Dead-letter path",
  "menu.setConsumerGroup": "Set consumer group…",
  "menu.route": "Route",
  "menu.fromSide": "From side",
  "menu.toSide": "To side",
  "menu.align": "Align",
  "menu.distribute": "Distribute",
  "menu.horizontally": "Horizontally",
  "menu.vertically": "Vertically",
  "menu.tidyUp": "Tidy up",
  "menu.addBoundary": "Add boundary",
  "menu.colour": "Colour",
  "menu.fitToContents": "Fit to contents",
  // Commands. Collapse: a boundary (a box drawn around parts of a system) shows as one small card, and what's in it is
  // hidden. Expand: it opens again. Nothing is deleted or moved. The same words as a folder's in a file list.
  "menu.collapse": "Collapse",
  "menu.expand": "Expand",
  "menu.collapseAll": "Collapse all",
  "menu.expandAll": "Expand all",
  "menu.convertToZone": "Convert to zone",
  "menu.convertToBoundary": "Convert to boundary",
  "menu.removeBoundary": "Remove boundary",
  "menu.deleteBoundaryAndNodes": "Delete boundary and nodes",
  "menu.noMatches": "No matches",
  "library.findAStencil": "Find a stencil",
  "library.clearSearch": "Clear search",
  "library.showStencilsFromOneFamily": "Show stencils from one family",
  "library.stencilFamily": "Stencil family",
  "library.enterAddsTheFirst": "Enter adds the first",
  "library.searchAllFamilies": "Search all families",
  "library.text": "Text",
  "library.plainTextTitlesAndCaptionsT": "Plain text: titles and captions (T)",
  "library.note": "Note",
  "library.aStickyNote": "A sticky note",
  "library.zone": "Zone",
  "library.aLabelledRegionBehindNodesUnlikeABoundaryNodesDon":
    "A labelled region behind nodes. Unlike a boundary, nodes don't move with it",
  "library.aPlainShapeForWhenNoStencilFitsRectangleEllipse":
    "A plain shape for when no stencil fits: rectangle, ellipse, diamond, cylinder",
  "library.textNotesZonesAndShapesTheyDonTTakePart":
    "Text, notes, zones and shapes. They don't take part in the simulation",
  "gallery.addToCurrentDiagram": "Add to current diagram",
  "gallery.viewDetails": "View details",
  "gallery.copyId": "Copy id",
  "gallery.copyAsJSONNode": "Copy as JSON node",
  "gallery.moreFamilies": "More families",
  "gallery.allVendors": "All vendors",
  "gallery.filterByVendor": "Filter by vendor",
  "gallery.findAVendor": "Find a vendor",
  "gallery.categories": "Categories",
  "gallery.simulationRoles": "Simulation roles",
  "gallery.searchNamesVendorsRolesOrTrySb": "Search names, vendors, roles, or try “sb”",
  "gallery.filterByFamily": "Filter by family",
  "gallery.all": "All ",
  "gallery.vendor": "Vendor ",
  "gallery.searchCoversNamesVendorsIdsRolesAndEverydayShorthandLike":
    "Search covers names, vendors, ids, roles and everyday shorthand like sb, pg, k8s or lambda.",
  "gallery.clearFilters": "Clear filters",
  "gallery.closeStencilDetails": "Close stencil details",
  "gallery.dropToAddItToYourDiagram": "Drop to add it to your diagram",
  "gallery.copyStencilId": "Copy stencil id",
  "gallery.previousStencil": "Previous stencil",
  "gallery.previous": "Previous (←)",
  "gallery.nextStencil": "Next stencil",
  "gallery.next": "Next (→)",
  "gallery.closeDetails": "Close details",
  "gallery.closeEsc": "Close (Esc)",
  "gallery.inASimulation": "In a simulation",
  "gallery.stencilId": "Stencil id",
  "gallery.category": "Category",
  "gallery.family": "Family",
  "gallery.accent": "Accent",
  "gallery.copyAccentColour": "Copy accent colour",
  "gallery.newNodesSay": "New nodes say",
  "gallery.addToCurrentDiagramText": " Add to current diagram",
  "gallery.newDiagramWithThis": "New diagram with this",
  "command.actions": "Actions",
  "command.addStencil": "Add stencil",
  "command.commandPalette": "Command palette",
  "command.searchCommands": "Search commands",
  "command.commands": "Commands",
  "command.tryToAddAStencilOrToFindANode": " Try + to add a stencil or @ to find a node.",
  "command.move": " move ",
  "command.run": " run ",
  "command.close": " close",
  "command.on": "(on)",
  "canvas.rightClickAnythingForItsActions": " Right-click anything for its actions",
  "canvas.dismissTip": "Dismiss tip",
  "canvas.dismiss": "Dismiss",
  "edit.makeItAMessage": "Make it a message",
  "edit.makeItAFlow": "Make it a flow",
  "chrome.messaging": "Messaging",
  "chrome.compute": "Compute",
  "chrome.data": "Data",
  "chrome.network": "Network",
  "chrome.onPremNetwork": "On-prem network",
  "chrome.observability": "Observability",
  "chrome.securityConfig": "Security & config",
  "chrome.clientsExternal": "Clients & external",
  "chrome.generic": "Generic",
  "chrome.brokersTopicsQueuesAndStreamsThatCarryMessagesBetweenServices":
    "Brokers, topics, queues and streams that carry messages between services.",
  "chrome.whereCodeRunsServicesFunctionsContainersAndOrchestrators":
    "Where code runs: services, functions, containers and orchestrators.",
  "chrome.databasesCachesObjectStorageAndAnalyticsPlatforms":
    "Databases, caches, object storage and analytics platforms.",
  "chrome.gatewaysLoadBalancersAndEdgeNetworksInFrontOfServices":
    "Gateways, load balancers and edge networks in front of services.",
  "chrome.routersSwitchesFirewallsAndLoadBalancersInYourOwnRacks":
    "Routers, switches, firewalls and load balancers in your own racks: branch, campus and data centre.",
  "chrome.metricsLogsAndTraces": "Metrics, logs and traces.",
  "chrome.identitySecretsAndConfigurationStores": "Identity, secrets and configuration stores.",
  "chrome.peopleDevicesAndExternalSystemsAtTheEdgeOfThe":
    "People, devices and external systems at the edge of the diagram.",
  "chrome.vendorNeutralShapesForAnythingElse": "Vendor-neutral shapes for anything else.",
  "chrome.rectangle": "Rectangle",
  "chrome.roundedRectangle": "Rounded rectangle",
  "chrome.ellipse": "Ellipse",
  "chrome.diamond": "Diamond",
  "chrome.cylinder": "Cylinder",
  "shape.stadium": "Stadium / Pill",
  "shape.subroutine": "Subprocess",
  "shape.dblCirc": "Double circle",
  "shape.hexagon": "Hexagon",
  "shape.leanR": "Parallelogram",
  "shape.leanL": "Parallelogram alt",
  "shape.trapB": "Trapezoid",
  "shape.trapT": "Trapezoid inverted",
  "shape.slRect": "Manual input",
  "shape.notchRect": "Card / Notched",
  "shape.linRect": "Lined process",
  "shape.divRect": "Divided process",
  "shape.tagRect": "Tagged process",
  "shape.processes": "Multi-process",
  "shape.delay": "Delay",
  "shape.notchPent": "Loop limit",
  "shape.hourglass": "Collate / Hourglass",
  "shape.fork": "Fork / Join",
  "shape.datastore": "Datastore",
  "shape.das": "Direct access storage",
  "shape.linCyl": "Disk storage",
  "shape.bowRect": "Stored data",
  "shape.flag": "Paper tape / Flag",
  "shape.winPane": "Internal storage",
  "shape.doc": "Document",
  "shape.docs": "Multi-document",
  "shape.linDoc": "Lined document",
  "shape.tagDoc": "Tagged document",
  "shape.bolt": "Communication link",
  "shape.comment": "Comment (brace left)",
  "shape.braceR": "Comment (brace right)",
  "shape.braces": "Double braces",
  "shape.curvTrap": "Display",
  "shape.asym": "Asymmetric tag",
  "shape.fCirc": "Filled junction",
  "shape.framedCircle": "Framed circle / Stop",
  "shape.crossCirc": "Crossed circle",
  "shape.tri": "Extract / Triangle",
  "shape.flipTri": "Manual file / Inverted",
  "shape.moreShapes": "More shapes",
  "shape.addShape": "Add shape…",
  "shape.searchShapes": "Search shapes",
  "shape.selectShape": "Select shape",
  "shape.categoryBasic": "Basic Shapes",
  "shape.categoryFlowchart": "Flowchart & Process",
  "shape.categoryStorage": "Data & Storage",
  "shape.categoryDocument": "Documents",
  "shape.categoryConnector": "Connectors & Decorators",
  "chrome.azure": "Azure",
  "chrome.aWS": "AWS",
  "chrome.googleCloud": "Google Cloud",
  "chrome.kubernetes": "Kubernetes",
  "chrome.onPremises": "On-premises",
  "chrome.neutral": "Neutral",
  "chrome.white": "White",
  "chrome.customColour": "Custom colour",
  "chrome.hexColour": "Hex colour code",
  "chrome.resetColour": "Reset colour",
  "chrome.canvasBackgroundTint": "Canvas background tint",
  "chrome.grey": "Grey",
  "chrome.yellow": "Yellow",
  "chrome.green": "Green",
  "chrome.blue": "Blue",
  "chrome.purple": "Purple",
  "chrome.red": "Red",
  "chrome.config": "Config",
  "chrome.secret": "Secret",
  "chrome.identity": "Identity",
  "chrome.telemetry": "Telemetry",
  "chrome.deploys": "Deploys",
  "chrome.dependsOn": "Depends on",
  "chrome.configDependency": "Config dependency",
  "chrome.secretDependency": "Secret dependency",
  "chrome.identityDependency": "Identity dependency",
  "chrome.deployment": "Deployment",
  "chrome.dependency": "Dependency",
  "chrome.kafkaStreaming": "Kafka & streaming",
  "chrome.openSource": "Open source",
  "chrome.saaS": "SaaS",
  "chrome.genericClients": "Generic & clients",
  "chrome.networkVendors": "Network vendors",
  "chrome.other": "Other",
  "chrome.azureServicesAndMicrosoftProducts": "Azure services and Microsoft products",
  "chrome.amazonWebServices": "Amazon Web Services",
  "chrome.googleCloudServices": "Google Cloud services",
  "chrome.kafkaPulsarRabbitMQNATSCDCAndStreamProcessors": "Kafka, Pulsar, RabbitMQ, NATS, CDC and stream processors",
  "chrome.databasesRuntimesOrchestrationAndToolingYouCanSelfHost":
    "Databases, runtimes, orchestration and tooling you can self-host",
  "chrome.hostedPlatformsDataObservabilityIdentityPaymentsMessagingAndAIAPIs":
    "Hosted platforms: data, observability, identity, payments, messaging and AI APIs",
  "chrome.vendorNeutralShapesPeopleDevicesAndPartners": "Vendor-neutral shapes, people, devices and partners",
  "chrome.routersSwitchesFirewallsAndLoadBalancersCiscoJuniperPaloAlto":
    "Routers, switches, firewalls and load balancers: Cisco, Juniper, Palo Alto, Fortinet, F5 and more",
  "chrome.vendorsWithoutAFamilyYet": "Vendors without a family yet",
  "chrome.top": "Top",
  "chrome.right": "Right",
  "chrome.bottom": "Bottom",
  "chrome.left": "Left",
  "chrome.routeFromSide": "Route from side",
  "chrome.routeToSide": "Route to side",
  "chrome.valueAuto": "{name} › Auto",
  "chrome.valueValue": "{parent} › {leaf}",
  "chrome.reconnectFromValue": "Reconnect from › {name}",
  "chrome.reconnectToValue": "Reconnect to › {name}",
  "chrome.grid": "Grid",
  "chrome.snapping": "Snapping",
  "chrome.minimap": "Minimap",
  "chrome.inspector": "Inspector",
  "chrome.deleteValueItemsOtherValueItems": "Delete {count, plural, one {{count} items} other {{count} items}}",
  "chrome.delete": "Delete",
  "chrome.editText": "Edit text",
  "chrome.request": "Request",
  "chrome.message": "Message",
  "chrome.relationship": "Relationship",
  "chrome.contextMenu": "Context menu",
  "chrome.liveViewIsnTAvailableForThisDiagram": "Live view isn't available for this diagram.",
  "chrome.couldnTRunValue": "Couldn't run “{name}”.",
  "chrome.searchActionsNodesAndStencils": "Search actions, nodes and stencils…",
  "chrome.searchDiagramsAndStencils": "Search diagrams and stencils…",
  "chrome.noMatchesForValue": "No matches for “{query}”.",
  "chrome.nothingToShowHere": "Nothing to show here.",
  "chrome.typeToSearchActionsOnly": "Type > to search actions only",
  "chrome.typeToSearchNodesOnly": "Type @ to search nodes only",
  "chrome.typeToSearchAddStencilOnly": "Type + to search add stencil only",
  "chrome.valueResultOtherValueResults": "{count, plural, one {{count} result} other {{count} results}}",
  "command.recent": "Recent",
  "command.goToNode": "Go to node",
  "command.diagrams": "Diagrams",
  "chrome.allFamiliesValueOtherValue": "All families ({count, plural, one {{count}} other {{count}}})",
  "chrome.valueValueOtherValue": "{name} ({count, plural, one {{count}} other {{count}}})",
  "chrome.valueMatchOtherValueMatches": "{count, plural, one {{count} match} other {{count} matches}}",
  "chrome.nothingMatchesValueInValue": "Nothing matches “{query}” in {family}.",
  "chrome.nothingMatchesValue": "Nothing matches “{query}”.",
  "chrome.clientsWebhooks": "Clients & webhooks",
  "chrome.externalSystems": "External systems",
  "library.aClickAddsAfterBValueBConnectedDragTo":
    "A click adds after <b>{name}</b>, connected. Drag to place it anywhere.",
  "chrome.rounded": "Rounded",
  "chrome.valueAPlainShapeForWhenNoStencilFits": "{shape}: a plain shape for when no stencil fits",
  "chrome.addValue": "Add {name}",
  "chrome.goLiveToReplayValueOtherValueSavedSimulations":
    "Go live to replay {count, plural, one {its saved simulation} other {its {count} saved simulations}}",
  "chrome.goLiveToWatchMessagesFlow": "Go live to watch messages flow",
  "chrome.requestTheCallerWaitsForAReply": "Request: the caller waits for a reply",
  "chrome.valueNoMessagesFlowHere": "{relationship}: no messages flow here",
  "chrome.couldnTAddValueValue": "Couldn't add {kind}: {error}",
  "chrome.couldnTFindRoomNothingMoved": "Couldn't find room. Nothing moved.",
  "chrome.valueOtherValueConnectionsAreFlowsAgainMessagesFlowOver":
    "{count, plural, one {1 connection is a flow again: messages flow over it in Live} other {{count} connections are flows again: messages flow over them in Live}}",
  "chrome.valueConnectionsChangedRelationshipToMatchTheirStencilsOtherValue":
    "{count, plural, one {{count} connections changed relationship to match their stencils} other {{count} connections changed relationship to match their stencils}}",
  "chrome.dependencies": "dependencies",
  "chrome.valueNoMessagesFlowOverItOtherValueConnectionsAre":
    "{count, plural, one {1 connection is now {relationship}: no messages flow over it} other {{count} connections are now {relationship}: no messages flow over them}}",
  "chrome.valueVendorOtherValueVendors": "{count, plural, one {{count} vendor} other {{count} vendors}}",
  "chrome.valueMenu": "{name} menu",
  "chrome.copiedValue": "Copied {what}",
  "chrome.couldnTReachTheClipboard": "Couldn't reach the clipboard",
  "chrome.jSONNode": "JSON node",
  "chrome.id": "id",
  "chrome.colour": "colour",
  "chrome.valueStencilsOtherValueStencilsFromValueVendorsOtherValue":
    "{count, plural, one {{count} stencils} other {{count} stencils}} from {vendors, plural, one {{vendors} vendors} other {{vendors} vendors}}",
  "chrome.valueOtherValueOfValueStencilsOtherValueStencils":
    "{count, plural, one {{count}} other {{count}}} of {total, plural, one {{total} stencils} other {{total} stencils}}",
  "chrome.removeValueFilter": "Remove {vendor} filter",
  "chrome.nothingMatchesValueInValueText": "Nothing matches “{query}” in {scope}.",
  "chrome.noStencilsHereYetInValue": "No stencils here yet in {scope}.",
  "chrome.noStencilsHereYet": "No stencils here yet.",
  "chrome.valueValueOpenDetails": "{name}, {vendor}. Open details",
  "chrome.noFileAtValue": "No file at {path}",
  "chrome.missingValue": "missing {file}",
  "chrome.accentValue": "Accent {colour}",
  "chrome.valueOfValueOtherValue": "{index, number} of {total, plural, one {{total}} other {{total}}}",
  "chrome.renameNode": "Rename node",
  "chrome.renameBoundary": "Rename boundary",
  "chrome.edgeProperties": "Edge properties",
  "chrome.annotationProperties": "Annotation properties",
  "chrome.boundaryProperties": "Boundary properties",
  "chrome.nodeProperties": "Node properties",
  "chrome.copyNode": "Copy node",
  "chrome.copyBoundary": "Copy boundary",
  "chrome.copyAnnotation": "Copy annotation",
  "chrome.copySelection": "Copy selection",
  "chrome.cutNode": "Cut node",
  "chrome.cutAnnotation": "Cut annotation",
  "chrome.cutSelection": "Cut selection",
  "chrome.duplicateNode": "Duplicate node",
  "chrome.duplicateBoundary": "Duplicate boundary",
  "chrome.duplicateAnnotation": "Duplicate annotation",
  "chrome.deleteNode": "Delete node",
  "chrome.deleteEdge": "Delete edge",
  "chrome.deleteAnnotation": "Delete annotation",
  "chrome.reconnectEdge": "Reconnect edge",
  "chrome.backToEditing": "Back to editing",
  "chrome.goLive": "Go live",
  // The Live button over the canvas, and its tooltip. L is its shortcut key.
  "live.toggle": "Live",
  "live.toggleBack": "Back to editing (L or Esc)",
  "live.toggleWatch": "Go live: watch messages flow through this diagram (L)",
  "live.toggleReplay":
    "{count, plural, =1 {Go live: watch messages flow, or replay the saved simulation (L)} one {Go live: watch messages flow, or replay {count} saved simulations (L)} other {Go live: watch messages flow, or replay {count} saved simulations (L)}}",
  "chrome.runValue": "Run “{name}”",
  "chrome.goesLive": "goes live",
  "chrome.afterValue": "after {name}",
  "chrome.exampleValue": "Example · {theme}",
  "chrome.example": "Example",
  "chrome.yourDiagram": "Your diagram",
  // Said by screen readers when the arrow keys find no connection, or nothing on that side, to go to.
  "canvas.noEdges": "{name} has no {side, select, out {outgoing} other {incoming}} edges.",
  // Said by screen readers for a collapsed boundary (shown as one card): its name and how many components it holds.
  "canvas.collapsedBoundary": "{name}, collapsed boundary, {count, plural, one {# component} other {# components}}",
  // On a collapsed boundary's card, under its name. Components: services, queues, databases.
  "canvas.componentCount": "{count, plural, one {# component} other {# components}}",
  // The label of one line drawn for several connections between two collapsed boundaries. {count} is at least 2.
  "canvas.rolledConnections": "{count, plural, one {# connection} other {# connections}}",
  // Hover text of such a line lists its connections, one per line, by label or as "A → B". This is the last line when
  // there are more than fit: how many aren't listed. {count} is at least 2.
  "canvas.andMore": "{count, plural, one {and # more} other {and # more}}",
  // Hover text and screen-reader name of one line with an arrowhead at both ends: some things in boundary {a} depend on
  // things in boundary {b}, and the other way round. Both are the boundaries' own names, quoted because a name can have
  // an "and" of its own.
  "canvas.dependMutually": "“{a}” and “{b}” depend on each other",
  // The button on a collapsed boundary's card, for screen readers. {name} is the boundary's.
  "canvas.expandNamed": "Expand {name}",
  "canvas.collapseNamed": "Collapse {name}",
  // Said by screen readers right after collapsing or expanding.
  "canvas.boundaryCollapsed": "{name} collapsed: one card for {count, plural, one {# component} other {# components}}",
  "canvas.boundaryExpanded": "{name} expanded",
  "canvas.collapsedTo": "{count, plural, one {Collapsed to # card} other {Collapsed to # cards}}",
  "canvas.expandedAll": "Everything expanded",
  // A message, with the button "Expand all" (menu.expandAll): someone tried to move, add or connect something while
  // some boundaries are collapsed.
  "canvas.expandToMove": "Expand all to move, add or connect things",
  // A message, when Collapse all was chosen but the diagram has no boundaries around its parts. Ctrl+G adds one.
  "canvas.collapseNeedsBoundaries":
    "First draw a boundary around each part of the diagram: select its components and press Ctrl+G",
  // On a collapsed boundary's card while Live runs the simulation: what's wrong with one component inside it. {name} is
  // the component's. Kept short: a card has room for about 30 letters. The first is about messages it can't process.
  "canvas.troubleFailing": "{name} is failing",
  // It answers "too many requests", because of a limit someone set or because it's full.
  "canvas.troubleRefusing": "{name} is turning requests away",
  "canvas.troublePaused": "{name} is paused",
  // Anything else that Live calls "Needs attention" at a component inside a collapsed boundary, such as busy threads.
  "canvas.troubleAttention": "{name} needs attention",
  // It was down, and is up again; what it lost still shows elsewhere.
  "canvas.troubleRecovering": "{name} is recovering",
  // In Live, the last line of the hover text of one line drawn for several connections. {rate} counts messages per
  // second, and a message that is sent again counts again.
  "canvas.lineRate": "{rate, number}/s on these connections, every attempt counted",
  // Messages, with Undo, after deleting collapsed boundaries: everything inside is deleted too.
  "canvas.cardDeleted": "Deleted {name} and {count, plural, one {its # component} other {its # components}}",
  "canvas.cardsDeleted":
    "Deleted {cards, plural, one {# boundary} other {# boundaries}} and {count, plural, one {# component} other {# components}}",
  "canvas.nothingThere": "Nothing {side, select, right {to the right} left {to the left} up {above} other {below}}.",
  "canvas.addAConnectedNode": "Add a connected node",
  "canvas.addANode": "Add a node…",
  "canvas.addANodeText": "Add a node",
  "canvas.discardYourEditsToThisDiagramUndoable": "Discard your edits to this diagram (undoable)",
  "canvas.editedReset": " Edited, reset",
  "canvas.thisDiagramIsEmpty": "This diagram is empty",
  "chrome.pastedFromAPrivateDiagramSoThisOneIsPrivate":
    "Pasted from a private diagram, so this one is private now: no share links, cloud saves or AI.",
  "chrome.thatCameFromAPrivateDiagramPasteItIntoOne":
    "That came from a private diagram. Paste it into one of your diagrams, not an example or a shared one.",
  "chrome.valueLeftValue": "{name} left {boundary}",
  "chrome.valueNodesLeftValueOtherValueNodesLeftValue":
    "{count, plural, one {{count} nodes left {boundary}} other {{count} nodes left {boundary}}}",
  "chrome.movedTheTextOffANode": "Moved the text off a node.",
  "chrome.movedTheTextOffAnEdge": "Moved the text off an edge.",
  "chrome.theBoundary": "the boundary",
  "chrome.addedValueOtherValueNodesToValue": "Added {count, plural, one {1 node} other {{count} nodes}} to {name}",
  "chrome.tookValueOtherValueNodesOutOfValue": "Took {count, plural, one {1 node} other {{count} nodes}} out of {name}",
  "chrome.addedValueOtherValueNodesToValueAndTookValue":
    "Added {count, plural, one {1 node} other {{count} nodes}} to {name} and took {released, plural, one {{released}} other {{released}}} out",
  "chrome.fitViewValue": "Fit view ({combo})",
  "camera.overview": "Overview",
  "camera.focus": "Focus",
  "camera.follow": "Follow",
  "camera.following": "Following",
  "camera.custom": "Custom",
  "camera.requests": "Requests",
  "camera.dig": "Select a service, or a zone name, to focus",
  "camera.more": "+{count} more",
  "chrome.zoomIn": "Zoom in",
  "chrome.zoomOut": "Zoom out",
  "chrome.hideZoomControls": "Hide zoom controls",
  "chrome.showZoomControls": "Show zoom controls",
  "chrome.doubleClickTheCanvasToAddANodeOrOpen":
    "Double-click the canvas to add a node, or open the stencil panel on the left.",
  "chrome.dragAStencilFromTheLeftOrDoubleClickThe":
    "Drag a stencil from the left, or double-click the canvas to add one.",
  "chrome.untitledBoundary": "Untitled boundary",
  "chrome.nothingSelected": "Nothing selected",
  "chrome.valueSelected": "{name} selected",
  "chrome.undoneValue": "Undone. {selection}.",
  "chrome.redoneValue": "Redone. {selection}.",
  "chrome.couldnTStartANewDiagramValue": "Couldn't start a new diagram. {error}",
  "chrome.startedValueInYourDiagrams": "Started “{name}” in Your diagrams.",
  "chrome.privateAlwaysItComesFromALocalOnlyExample": "Private: always, it comes from a local-only example",
  "chrome.privateDiagramWhatThisMeans": "Private diagram: what this means",
  "chrome.alwaysPrivateNoShareLinksCloudSavesOrAI": "Always private: no share links, cloud saves or AI",
  "chrome.privateNoShareLinksCloudSavesOrAI": "Private: no share links, cloud saves or AI",
  "gallery.iconCreditsProductLogosAndServiceIconsAreTrademarksOfText":
    "Icon credits: product logos and service icons are trademarks of their owners and are shown to identify those products. Microsoft Entra ID icon by <source>selfh.st</source>, <licence>CC BY 4.0</licence>. Generic glyphs from <glyphs>Lucide</glyphs> (ISC). Full sources and licences are in docs/ICONS.md.",
  "gallery.source": "source",
  "gallery.emitsMessages": "Emits messages",
  "gallery.topic": "topic",
  "gallery.pubSubEverySubscriberGetsACopy": "Pub/sub: every subscriber gets a copy",
  "gallery.queue": "queue",
  "gallery.pointToPointOneConsumerPerMessage": "Point-to-point: one consumer per message",
  "gallery.stream": "stream",
  "gallery.orderedPartitionedLog": "Ordered, partitioned log",
  "gallery.processor": "processor",
  "gallery.receivesTransformsForwards": "Receives, transforms, forwards",
  "gallery.gateway": "gateway",
  "gallery.routesOrPassesRequestsThrough": "Routes or passes requests through",
  "gallery.store": "store",
  "gallery.persistsData": "Persists data",
  "gallery.sink": "sink",
  "gallery.terminalConsumer": "Terminal consumer",
  "gallery.decorative": "decorative",
  "gallery.notPartOfTheFlow": "Not part of the flow",
  "gallery.startsMessagesSimulatedTrafficBeginsHereUsersDevicesSchedulersAnd":
    "Starts messages. Simulated traffic begins here: users, devices, schedulers and producers.",
  "gallery.pubSubEveryOutgoingConnectionReceivesItsOwnCopyOf":
    "Pub/sub. Every outgoing connection receives its own copy of each message.",
  "gallery.pointToPointEachMessageGoesToExactlyOneOutgoing":
    "Point-to-point. Each message goes to exactly one outgoing connection, so consumers compete for work.",
  "gallery.anOrderedPartitionedLogLikeATopicEveryConsumerGets":
    "An ordered, partitioned log. Like a topic, every consumer gets every message, in order within a partition.",
  "gallery.receivesAMessageDoesItsWorkThenForwardsTheResult":
    "Receives a message, does its work, then forwards the result to every outgoing connection.",
  "gallery.passesRequestsThroughToWhateverSitsBehindItWithoutHolding":
    "Passes requests through to whatever sits behind it, without holding on to them.",
  "gallery.persistsWhatArrivesMessagesEndTheirJourneyHere": "Persists what arrives. Messages end their journey here.",
  "gallery.aTerminalConsumerMessagesEndHereWithoutBeingStoredLike":
    "A terminal consumer. Messages end here without being stored, like email delivery or monitoring.",
  "gallery.decorativeItIsnTPartOfTheMessageFlowSo":
    "Decorative. It isn't part of the message flow, so the simulation passes over it.",
  "gallery.microsoftIconTermsUseInArchitectureDiagramsUnaltered":
    "Microsoft icon terms: use in architecture diagrams, unaltered",
  "gallery.aWSIconTermsUseInArchitectureDiagramsUnaltered": "AWS icon terms: use in architecture diagrams, unaltered",
  "gallery.apache20OrCCBY40": "Apache-2.0 or CC BY 4.0",
  "gallery.cCBY40AttributionRequired": "CC BY 4.0, attribution required",
  "gallery.cC0ArtworkTheLogoIsItsOwnerSTrademark": "CC0 artwork; the logo is its owner's trademark",
  "gallery.googleCloudIcons": "Google Cloud icons",
  "gallery.kubernetesCommunityIcons": "Kubernetes community icons",
  "menu.valueNodeValueEdgeValueGroupValueSelectionValueAnnotation":
    "{target, select, canvas {canvas menu} node {node menu} edge {edge menu} group {group menu} selection {selection menu} annotation {annotation menu} other {{target} menu}}",
  "canvas.undoValue": "Undo ({combo})",
  "canvas.redoValue": "Redo ({combo})",
  "command.deleteBoundary": "Delete boundary",
  "chrome.renameAnnotation": "Rename annotation",
  "chrome.itsBoundary": "its boundary",
  "chrome.theirBoundaries": "their boundaries",
  "library.addingAndShortcuts":
    "Drag onto the canvas or click to add. <palette>{paletteCombo}</palette> finds anything; <shortcuts>?</shortcuts> lists shortcuts.",
  "gallery.missingIcons": " {count, plural, one {{count} missing an icon} other {{count} missing an icon}}",
  "edit.finiteGeometry": "its geometry must be finite.",
  "edit.coordinateBudget": "it's outside the coordinate budget. Move the selection closer to the origin.",
  "edit.annotationLimit":
    "Couldn't convert this boundary: the diagram already has {limit} annotations. Remove an annotation and try again.",
  "edit.annotationInsertLimit":
    "This diagram has reached the limit of {limit, number} annotations. Remove an annotation and try again.",
  "edit.annotationTextLimit":
    "Couldn't convert this boundary: its label exceeds {limit} characters. Shorten the label and try again.",
  "edit.annotationSize": "its size must be between 1 and {limit} pixels. Choose a smaller selection.",
  "broker.deliveryModel":
    "Brokers redeliver failed messages and use a dead-letter queue the way their vendor does by default.",
  "broker.partitions": "Partitions",
  "broker.shards": "Shards",
  "broker.subscriptions": "Subscriptions",
  "broker.bindings": "Bindings",
  "broker.group": "Consumer group",
  "broker.subscription": "Subscription",
  "broker.binding": "Binding",
  "broker.assignmentHint": "Instances / group",
  "broker.replicaHint": "Instances",
  "broker.groupHint": "Same name: competing readers.",
  "broker.fanout": "One copy per named route.",
  "broker.current": "p2",
  "broker.exportLoss": "Legacy export changes broker allocation.",
  "broker.wrapper": "Infrastructure. Model traffic on a topic.",
  "broker.named": "{kind}: {name}",
  "broker.assigned": "Assigned instances: {active, number} / {configured, number}",
  "broker.noReader": "No readers. Add a reader.",
  "broker.inputs": "Inputs & capacity",
  "broker.assignmentNote": "All configured reader instances already have an assignment.",
  "broker.fix": "{name}: {kind} → {count, number}",
  "broker.waiting": "Waiting · {kind} {name} ({readers}): {count, number}",
  "stencil.kafkaTopicName": "Kafka Topic",
  "stencil.kafkaTopicDescription": "Partitioned, replicated log; every consumer group gets every record.",
  "stencil.subtitleTopic": "topic",
  "stencil.kafkaClusterName": "Kafka Cluster",
  "stencil.kafkaClusterDescription": "A set of Kafka brokers hosting topics and partitions.",
  "stencil.subtitleCluster": "cluster",
  "stencil.kafkaConnectDescription": "Source/sink connectors streaming data between Kafka and external systems.",
  "stencil.subtitleConnector": "connector",
  "stencil.kafkaSchemaRegistryName": "Schema Registry",
  "stencil.kafkaSchemaRegistryDescription": "Central store of Avro/Protobuf/JSON schemas for Kafka topics.",
  "stencil.subtitleSchemas": "schemas",
  "stencil.kafkaKsqldbDescription": "Streaming SQL engine for filtering, joining and aggregating Kafka topics.",
  "stencil.subtitleStreamProcessor": "stream processor",
  "stencil.azureServiceBusQueueName": "Service Bus Queue",
  "stencil.azureServiceBusQueueDescription": "Durable point-to-point queue with sessions, DLQ and competing consumers.",
  "stencil.subtitleQueue": "queue",
  "stencil.azureServiceBusTopicName": "Service Bus Topic",
  "stencil.azureServiceBusTopicDescription": "Pub/sub topic; each subscription receives its own copy of every message.",
  "stencil.azureEventHubsDescription": "Partitioned big-data event streaming service (Kafka-compatible).",
  "stencil.subtitleEventHub": "event hub",
  "stencil.azureEventGridDescription": "Serverless event routing with push delivery and filtering.",
  "stencil.azureStorageQueueDescription": "Simple, cheap queue in an Azure Storage account.",
  "stencil.rabbitmqExchangeName": "RabbitMQ Exchange",
  "stencil.rabbitmqExchangeDescription": "Routes messages to bound queues (direct, topic, fanout, headers).",
  "stencil.subtitleExchange": "exchange",
  "stencil.rabbitmqQueueName": "RabbitMQ Queue",
  "stencil.rabbitmqQueueDescription": "Buffers messages for competing consumers.",
  "stencil.awsSqsDescription": "Fully managed message queue (standard or FIFO).",
  "stencil.awsSnsDescription": "Pub/sub fan-out to SQS, Lambda, HTTP, email and SMS.",
  "stencil.awsEventbridgeDescription": "Serverless event bus with rule-based routing.",
  "stencil.subtitleEventBus": "event bus",
  "stencil.awsKinesisDescription": "Sharded real-time data stream.",
  "stencil.subtitleStream": "stream",
  "stencil.gcpPubsubDescription": "Global managed pub/sub messaging.",
  "stencil.natsSubjectName": "NATS Subject",
  "stencil.natsSubjectDescription": "Lightweight subject-based pub/sub (optionally persisted with JetStream).",
  "stencil.subtitleSubject": "subject",
  "stencil.redisStreamName": "Redis Stream",
  "stencil.redisStreamDescription": "Append-only log with consumer groups inside Redis.",
  "stencil.confluentCloudDescription":
    "Managed Kafka from Confluent (Cloud or Platform) with connectors, governance and Flink.",
  "stencil.subtitleKafkaTopic": "kafka topic",
  "stencil.kafkaStreamsDescription":
    "Java library for stateful stream processing that reads from and writes back to Kafka.",
  "stencil.subtitleStreamApp": "stream app",
  "stencil.debeziumDescription": "Change data capture: turns database row changes into an event stream.",
  "stencil.pulsarTopicName": "Pulsar Topic",
  "stencil.pulsarTopicDescription": "Multi-tenant pub/sub with tiered storage and shared or exclusive subscriptions.",
  "stencil.mqttBrokerName": "MQTT Broker",
  "stencil.mqttBrokerDescription":
    "Lightweight pub/sub for devices (Mosquitto, EMQX, HiveMQ); every subscriber to a topic gets a copy.",
  "stencil.awsMskDescription": "Managed Streaming for Apache Kafka: AWS-run Kafka clusters.",
  "stencil.awsMqDescription": "Managed ActiveMQ and RabbitMQ brokers for JMS and AMQP workloads.",
  "stencil.azureFunctionsDescription": "Event-driven serverless functions.",
  "stencil.subtitleFunction": "function",
  "stencil.azureAppServiceDescription": "Managed hosting for web apps and APIs.",
  "stencil.azureContainerAppsDescription": "Serverless containers with KEDA-based autoscaling.",
  "stencil.subtitleContainerApp": "container app",
  "stencil.azureAksDescription": "Azure Kubernetes Service — managed Kubernetes clusters.",
  "stencil.azureLogicAppsDescription": "Low-code workflows and integrations with hundreds of connectors.",
  "stencil.subtitleWorkflow": "workflow",
  "stencil.azureSignalrDescription": "Managed real-time WebSocket messaging to clients.",
  "stencil.awsLambdaDescription": "Serverless functions triggered by events.",
  "stencil.awsEcsDescription": "Managed container orchestration (EC2 or Fargate).",
  "stencil.subtitleService": "service",
  "stencil.awsStepFunctionsDescription": "Serverless state-machine workflow orchestration.",
  "stencil.subtitleStateMachine": "state machine",
  "stencil.k8sPodName": "Kubernetes Pod",
  "stencil.k8sPodDescription": "Smallest deployable unit: one or more co-located containers.",
  "stencil.subtitlePod": "pod",
  "stencil.k8sDeploymentName": "Kubernetes Deployment",
  "stencil.k8sDeploymentDescription": "Declarative, replicated set of pods with rolling updates.",
  "stencil.subtitleDeployment": "deployment",
  "stencil.dockerContainerName": "Docker Container",
  "stencil.dockerContainerDescription": "A containerised process.",
  "stencil.subtitleContainer": "container",
  "stencil.serviceDotnetName": ".NET Service",
  "stencil.serviceDotnetDescription": "Microservice built with .NET / ASP.NET Core.",
  "stencil.serviceJavaName": "Java Service",
  "stencil.serviceJavaDescription": "Microservice on the JVM (Spring Boot, Quarkus, ...).",
  "stencil.serviceNodeName": "Node.js Service",
  "stencil.serviceNodeDescription": "Microservice built on Node.js.",
  "stencil.servicePythonName": "Python Service",
  "stencil.servicePythonDescription": "Microservice built with Python (FastAPI, Django, ...).",
  "stencil.serviceGoName": "Go Service",
  "stencil.serviceGoDescription": "Microservice written in Go.",
  "stencil.flinkDescription": "Stateful stream and batch processing with event-time windows and exactly-once state.",
  "stencil.subtitleStreamJob": "stream job",
  "stencil.gcpDataflowDescription": "Managed Apache Beam pipelines for streaming and batch data.",
  "stencil.subtitlePipeline": "pipeline",
  "stencil.temporalDescription": "Durable workflow engine: code-defined workflows that survive crashes and retries.",
  "stencil.camundaDescription": "BPMN process orchestration across services, people and systems.",
  "stencil.subtitleProcess": "process",
  "stencil.airflowDescription": "Schedules and runs data pipelines defined as Python DAGs.",
  "stencil.gcpCloudRunDescription": "Serverless containers that scale to zero on Google Cloud.",
  "stencil.gcpCloudFunctionsDescription": "Event-driven serverless functions on Google Cloud.",
  "stencil.gcpGkeDescription": "Google Kubernetes Engine: managed Kubernetes clusters.",
  "stencil.azureStaticWebAppsDescription": "Global static front-end hosting with an integrated serverless API.",
  "stencil.subtitleWebApp": "web app",
  "stencil.vercelDescription": "Front-end cloud: deploys web apps with edge and serverless functions.",
  "stencil.netlifyDescription": "Hosts web front ends with serverless and edge functions.",
  "stencil.cloudflareWorkersDescription": "Serverless functions running on Cloudflare's edge network.",
  "stencil.subtitleEdgeFunction": "edge function",
  "stencil.graphqlDescription": "Typed query endpoint that resolves one request across many backends.",
  "stencil.grpcName": "gRPC Service",
  "stencil.grpcDescription": "Service exposing Protobuf-typed RPCs over HTTP/2.",
  "stencil.postgresDescription": "Open-source relational database.",
  "stencil.subtitleDatabase": "database",
  "stencil.mysqlDescription": "Open-source relational database (MariaDB too).",
  "stencil.sqlserverDescription": "Microsoft SQL Server relational database.",
  "stencil.azureSqlDescription": "Managed SQL Server engine as a service.",
  "stencil.azureCosmosDbDescription": "Globally distributed multi-model NoSQL database.",
  "stencil.azureBlobStorageDescription": "Object storage for unstructured data.",
  "stencil.azureRedisDescription": "Managed Redis for caching, sessions and pub/sub.",
  "stencil.subtitleCache": "cache",
  "stencil.mongodbDescription": "Document database.",
  "stencil.redisCacheName": "Redis Cache",
  "stencil.redisCacheDescription": "In-memory key-value cache.",
  "stencil.elasticsearchDescription": "Distributed search and analytics engine.",
  "stencil.subtitleIndex": "index",
  "stencil.awsS3Description": "Object storage.",
  "stencil.subtitleBucket": "bucket",
  "stencil.awsDynamodbDescription": "Serverless key-value and document database.",
  "stencil.subtitleTable": "table",
  "stencil.snowflakeDescription": "Cloud data warehouse.",
  "stencil.subtitleWarehouse": "warehouse",
  "stencil.adobeAemDescription": "Headless CMS serving content fragments and treatments.",
  "stencil.subtitleContent": "content",
  "stencil.databricksDescription": "Lakehouse platform for data engineering and ML.",
  "stencil.subtitleLakehouse": "lakehouse",
  "stencil.gcpBigqueryDescription": "Serverless data warehouse for SQL analytics at scale.",
  "stencil.gcpSpannerDescription": "Globally distributed, strongly consistent relational database.",
  "stencil.gcpCloudSqlDescription": "Managed PostgreSQL, MySQL and SQL Server on Google Cloud.",
  "stencil.gcpFirestoreDescription": "Serverless document database with realtime listeners.",
  "stencil.subtitleDocuments": "documents",
  "stencil.awsRedshiftDescription": "Columnar data warehouse for SQL analytics on AWS.",
  "stencil.awsAuroraDescription": "MySQL- and PostgreSQL-compatible relational database built for the cloud.",
  "stencil.cassandraDescription": "Wide-column database for high write throughput across regions.",
  "stencil.subtitleKeyspace": "keyspace",
  "stencil.clickhouseDescription": "Columnar OLAP database for real-time analytics.",
  "stencil.subtitleAnalytics": "analytics",
  "stencil.supabaseDescription": "Hosted Postgres with auth, storage, realtime and edge functions.",
  "stencil.firebaseDescription": "App backend platform: realtime database, auth, hosting and messaging.",
  "stencil.subtitleRealtimeDb": "realtime db",
  "stencil.minioDescription": "S3-compatible object storage you can run anywhere.",
  "stencil.pineconeDescription": "Managed vector database for similarity search and RAG.",
  "stencil.subtitleVectorIndex": "vector index",
  "stencil.azureDataFactoryDescription": "Managed ETL/ELT pipelines that move and transform data.",
  "stencil.azureSynapseDescription": "Analytics service combining a SQL data warehouse with Spark.",
  "stencil.microsoftFabricDescription": "SaaS analytics platform with OneLake, warehousing and real-time intelligence.",
  "stencil.azureApiManagementDescription": "API gateway with policies, auth, quotas and a developer portal.",
  "stencil.subtitleGateway": "gateway",
  "stencil.azureFrontDoorDescription": "Global edge load balancer, CDN and WAF.",
  "stencil.azureAppGatewayDescription": "Regional L7 load balancer with WAF.",
  "stencil.awsApiGatewayDescription": "Managed REST, HTTP and WebSocket APIs.",
  "stencil.awsElbDescription": "Application / Network load balancer.",
  "stencil.nginxDescription": "Reverse proxy, load balancer and ingress.",
  "stencil.subtitleReverseProxy": "reverse proxy",
  "stencil.kongDescription": "API gateway with auth, rate-limiting and routing plugins.",
  "stencil.subtitleApiGateway": "api gateway",
  "stencil.cloudflareDescription": "Edge network: CDN, WAF, DNS and Workers.",
  "stencil.loadBalancerName": "Load Balancer",
  "stencil.loadBalancerDescription": "Distributes traffic across instances.",
  "stencil.envoyDescription": "L7 proxy and sidecar used by service meshes and edge gateways.",
  "stencil.subtitleProxy": "proxy",
  "stencil.istioDescription": "Service mesh adding mTLS, traffic policy and telemetry between services.",
  "stencil.subtitleMesh": "mesh",
  "stencil.linkerdDescription": "Lightweight service mesh with automatic mTLS and retries.",
  "stencil.traefikDescription": "Cloud-native reverse proxy and ingress controller with automatic discovery.",
  "stencil.subtitleIngress": "ingress",
  "stencil.haproxyDescription": "High-performance TCP/HTTP load balancer and reverse proxy.",
  "stencil.subtitleLoadBalancer": "load balancer",
  "stencil.genericCdnDescription": "Edge cache that serves content close to users.",
  "stencil.subtitleEdge": "edge",
  "stencil.genericDnsDescription": "Resolves names to the endpoints behind them.",
  "stencil.genericFirewallName": "Firewall / WAF",
  "stencil.genericFirewallDescription": "Filters traffic before it reaches your services.",
  "stencil.genericRouterName": "Router",
  "stencil.genericRouterDescription": "Forwards traffic between networks: WAN edge, branch, campus core.",
  "stencil.subtitleRouter": "router",
  "stencil.ciscoIsrDescription":
    "Branch and WAN edge routers: ISR 1000 and 4000, and their successors, the Catalyst 8000 edge platforms (older: 2900, 3800 like the 3825).",
  "stencil.subtitleEdgeRouter": "edge router",
  "stencil.juniperMxDescription": "Universal routing platform for the data-centre and service-provider edge.",
  "stencil.genericSwitchName": "Switch",
  "stencil.genericSwitchDescription": "Connects hosts on a network: access, core, or a data centre's leaf and spine.",
  "stencil.subtitleSwitch": "switch",
  "stencil.ciscoCatalystDescription": "Campus access and core switches (Catalyst 9200, 9300, 9500).",
  "stencil.subtitleCampusSwitch": "campus switch",
  "stencil.ciscoNexusDescription": "Data-centre leaf and spine switches (Nexus 9000, NX-OS or ACI).",
  "stencil.subtitleDataCentreSwitch": "data-centre switch",
  "stencil.aristaSwitchName": "Arista Switch",
  "stencil.aristaSwitchDescription":
    "Campus and data-centre switches running EOS (720XP campus, 7050X leaf, 7800R spine).",
  "stencil.subtitleLeafSpine": "leaf / spine",
  "stencil.juniperExDescription": "Campus access and aggregation switches (EX2300 to EX4650).",
  "stencil.juniperQfxDescription": "Data-centre leaf and spine switches (QFX5120 to QFX5240).",
  "stencil.arubaCxDescription": "HPE Aruba Networking CX campus and data-centre switches (6100 to 8360).",
  "stencil.genericNgfwName": "Firewall (NGFW)",
  "stencil.genericNgfwDescription":
    "A firewall appliance in your rack: allows or denies each connection, inspects what it allows.",
  "stencil.subtitleAppliance": "appliance",
  "stencil.paloaltoNgfwDescription": "PA-Series next-generation firewalls (PA-440 branch to PA-5440 data centre).",
  "stencil.fortinetFortigateDescription": "Next-generation firewalls with SD-WAN built in (FortiGate 70G to 3700F).",
  "stencil.ciscoSecureFirewallDescription":
    "Firepower Threat Defense and ASA firewalls (Secure Firewall 1200, 3100 and 4200 series).",
  "stencil.checkpointQuantumDescription": "Quantum Force security gateways (3920 branch to 19100 data centre).",
  "stencil.subtitleSecurityGateway": "security gateway",
  "stencil.juniperSrxDescription": "SRX firewalls and secure routers (SRX345 branch to SRX4600 data centre).",
  "stencil.subtitleFirewall": "firewall",
  "stencil.genericAdcDescription":
    "Application delivery controller: a hardware or virtual load balancer that health-checks its targets.",
  "stencil.f5BigipDescription": "BIG-IP Local Traffic Manager on rSeries (r2600 to r10900), VELOS or virtual editions.",
  "stencil.netscalerAdcDescription": "NetScaler (formerly Citrix ADC) on MPX, SDX or VPX (MPX 9210 to 17000Z).",
  "stencil.grafanaDescription": "Dashboards and alerting over metrics, logs and traces.",
  "stencil.subtitleDashboards": "dashboards",
  "stencil.prometheusDescription": "Pull-based metrics collection and time-series database.",
  "stencil.subtitleMetrics": "metrics",
  "stencil.datadogDescription": "SaaS monitoring, APM and log management.",
  "stencil.azureAppInsightsDescription": "APM and telemetry for apps, part of Azure Monitor.",
  "stencil.subtitleTelemetry": "telemetry",
  "stencil.opentelemetryName": "OpenTelemetry Collector",
  "stencil.opentelemetryDescription": "Vendor-neutral pipeline that receives, processes and exports telemetry.",
  "stencil.subtitleCollector": "collector",
  "stencil.splunkDescription": "Log search, SIEM and observability.",
  "stencil.subtitleLogs": "logs",
  "stencil.lokiDescription": "Grafana's log aggregation system, indexed by labels.",
  "stencil.jaegerDescription": "Distributed tracing backend for following requests across services.",
  "stencil.subtitleTraces": "traces",
  "stencil.kibanaDescription": "Search and dashboards over Elasticsearch logs and metrics.",
  "stencil.newRelicDescription": "Hosted observability: APM, logs, infrastructure and browser monitoring.",
  "stencil.sentryDescription": "Error tracking and performance monitoring for apps.",
  "stencil.subtitleErrors": "errors",
  "stencil.awsCloudwatchDescription": "AWS logs, metrics, alarms and dashboards; where Lambda writes by default.",
  "stencil.subtitleLogsMetrics": "logs · metrics",
  "stencil.azureKeyVaultDescription": "Managed secrets, keys and certificates.",
  "stencil.entraIdDescription": "Identity provider (formerly Azure AD): OAuth/OIDC tokens.",
  "stencil.subtitleIdentity": "identity",
  "stencil.vaultDescription": "Secrets management, dynamic credentials and encryption.",
  "stencil.oktaDescription": "Cloud identity provider for SSO, MFA and user lifecycle.",
  "stencil.auth0Description": "Customer identity platform for login, social sign-in and tokens.",
  "stencil.keycloakDescription": "Open-source identity and access management (OIDC, SAML).",
  "stencil.azureAppConfigDescription": "Central settings and feature flags; an entry can reference a Key Vault secret.",
  "stencil.subtitleConfigStore": "config store",
  "stencil.azureManagedIdentityDescription":
    "An Entra identity for a workload, with no stored credentials (also AKS workload identity).",
  "stencil.subtitleWorkloadIdentity": "workload identity",
  "stencil.awsSecretsManagerDescription": "Stores and rotates secrets such as database credentials and API keys.",
  "stencil.subtitleSecrets": "secrets",
  "stencil.awsParameterStoreDescription":
    "Systems Manager parameters; /aws/reference/secretsmanager/ paths pass through to Secrets Manager.",
  "stencil.subtitleParameters": "parameters",
  "stencil.awsIamRoleDescription": "The identity a Lambda function, ECS task or pod (IRSA) runs as.",
  "stencil.subtitleExecutionRole": "execution role",
  "stencil.gcpServiceAccountDescription":
    "A Google Cloud identity a workload runs as (GKE Workload Identity), granted IAM roles.",
  "stencil.subtitleServiceAccount": "service account",
  "stencil.gcpSecretManagerDescription": "Google Cloud's store for API keys, passwords and certificates.",
  "stencil.k8sConfigmapDescription": "Non-secret settings mounted into pods as files or environment variables.",
  "stencil.k8sSecretName": "Kubernetes Secret",
  "stencil.k8sSecretDescription": "Secret values mounted into pods; often synced from a vault.",
  "stencil.subtitleSecret": "secret",
  "stencil.clientUserName": "User",
  "stencil.clientUserDescription": "A person using the system.",
  "stencil.subtitleUser": "user",
  "stencil.clientBrowserName": "Web Browser",
  "stencil.webFrameworkDescription": "Web client built with {framework}.",
  "stencil.mobileFrameworkDescription": "Mobile client built with {framework}.",
  "examples.brandedClients": "Branded clients",
  "stencil.clientBrowserDescription": "Web front-end / SPA running in a browser.",
  "stencil.clientMobileName": "Mobile App",
  "stencil.clientMobileDescription": "iOS / Android application.",
  "stencil.subtitleMobileApp": "mobile app",
  "stencil.clientIotName": "IoT Device",
  "stencil.clientIotDescription": "Sensor or edge device emitting telemetry.",
  "stencil.subtitleDevice": "device",
  "stencil.clientTeamName": "Team",
  "stencil.clientTeamDescription": "A group of users, such as operators, support staff or a customer segment.",
  "stencil.subtitleUsers": "users",
  "stencil.genericExternalApiName": "External API",
  "stencil.genericExternalApiDescription": "A third-party HTTP API your system calls.",
  "stencil.iterableDescription": "Customer engagement API for events, user profiles and cross-channel campaigns.",
  "stencil.subtitleEngagementAPI": "engagement API",
  "stencil.brazeDescription": "Customer engagement API for user updates, events and messaging campaigns.",
  "stencil.segmentDescription": "Customer data API collecting events and routing them to connected destinations.",
  "stencil.subtitleCustomerDataAPI": "customer data API",
  "stencil.shopifyDescription": "Commerce API for store products, orders and customer data.",
  "stencil.subtitleCommerceAPI": "commerce API",
  "stencil.paypalDescription": "Payments API for checkout, payment capture and refunds.",
  "stencil.subtitlePaymentsAPI": "payments API",
  "stencil.adyenDescription": "Payments API for authorisation, capture and refunds across payment methods.",
  "stencil.clientPartnerName": "Partner System",
  "stencil.clientPartnerDescription": "External system or third-party API.",
  "stencil.subtitleExternal": "external",
  "stencil.stripeDescription": "Payments API: charges, subscriptions and payouts.",
  "stencil.subtitlePayments": "payments",
  "stencil.twilioDescription": "Communications API for SMS, voice and WhatsApp.",
  "stencil.sendgridDescription": "Transactional and marketing email delivery API.",
  "stencil.subtitleEmail": "email",
  "stencil.salesforceDescription": "CRM platform receiving leads, accounts and events.",
  "stencil.hubspotDescription": "Marketing and CRM platform for contacts and campaigns.",
  "stencil.slackDescription": "Team chat receiving alerts and notifications via webhooks or bots.",
  "stencil.subtitleNotifications": "notifications",
  "stencil.githubDescription": "Code hosting that emits webhooks on pushes, PRs and releases.",
  "stencil.subtitleWebhooks": "webhooks",
  "stencil.openaiDescription": "Hosted LLM API for chat, embeddings and tool calling.",
  "stencil.anthropicClaudeDescription": "Anthropic's hosted Claude models for chat, tool use and agents.",
  "stencil.genericEmailName": "Email",
  "stencil.genericEmailDescription": "Outbound email / notification delivery.",
  "stencil.genericSmsDescription": "Text message delivered to a phone number.",
  "stencil.genericPushName": "Mobile Push",
  "stencil.genericPushDescription": "Push notification to phones (APNs, FCM).",
  "stencil.subtitlePush": "push",
  "stencil.genericMarketingName": "Marketing Automation",
  "stencil.genericMarketingDescription":
    "Campaigns and journeys driven by customer data (Braze, Customer.io, Iterable).",
  "stencil.subtitleCampaigns": "campaigns",
  "stencil.genericWebhookName": "Webhook",
  "stencil.genericWebhookDescription": "Inbound HTTP callback from another system.",
  "stencil.subtitleWebhook": "webhook",
  "stencil.genericLlmName": "LLM API",
  "stencil.genericLlmDescription": "Any hosted or self-hosted large language model endpoint.",
  "stencil.genericServiceName": "Service",
  "stencil.genericServiceDescription": "A generic microservice.",
  "stencil.genericDatabaseName": "Database",
  "stencil.genericDatabaseDescription": "A generic database.",
  "stencil.genericQueueName": "Queue",
  "stencil.genericQueueDescription": "Point-to-point queue: each message goes to one consumer.",
  "stencil.genericTopicName": "Topic",
  "stencil.genericTopicDescription": "Pub/sub topic: every subscriber gets a copy.",
  "stencil.genericSchedulerName": "Scheduler",
  "stencil.genericSchedulerDescription": "Cron / timer that triggers work on a schedule.",
  "stencil.githubActionsDescription": "CI/CD workflows that build, test and deploy.",
  "stencil.genericBatchJobName": "Batch Job",
  "stencil.genericBatchJobDescription": "Processes a bounded set of records in one run, often on a schedule.",
  "stencil.subtitleBatch": "batch",
  "stencil.genericFileName": "File / Blob",
  "stencil.genericFileDescription": "A file share, blob or object stored by key.",
  "stencil.subtitleFiles": "files",
  "stencil.genericWarehouseName": "Data Warehouse",
  "stencil.genericWarehouseDescription": "Analytical store for reporting and BI.",
  "stencil.genericCacheName": "Cache",
  "stencil.genericCacheDescription": "Fast in-memory copy of hot data.",
  "stencil.genericSearchIndexName": "Search Index",
  "stencil.genericSearchIndexDescription": "Full-text index for search queries.",
  "stencil.genericVectorDbName": "Vector DB",
  "stencil.genericVectorDbDescription": "Stores embeddings for similarity search (pgvector, Weaviate, Qdrant).",
  "stencil.subtitleVectors": "vectors",
  "stencil.genericMlModelName": "ML Model",
  "stencil.genericMlModelDescription": "A trained model served for inference.",
  "stencil.subtitleInference": "inference",
  "stencil.terraformDescription": "Infrastructure as code that provisions cloud resources.",
  "stencil.argocdDescription": "GitOps controller that syncs Kubernetes clusters from Git.",
  "stencil.genericConfigStoreName": "Config Store",
  "stencil.genericConfigStoreDescription": "Any central configuration service or feature-flag store.",
  "stencil.subtitleConfig": "config",
  "stencil.genericSecretStoreName": "Secret Store",
  "stencil.genericSecretStoreDescription": "Any secrets manager or vault.",
  "stencil.genericIdentityProviderName": "Identity Provider",
  "stencil.genericIdentityProviderDescription": "Issues OAuth 2.0 / OIDC tokens to users and workloads.",
  "stencil.dbtDescription": "SQL transformations that build tested models (staging, marts) inside the warehouse.",
  "stencil.subtitleModels": "models",
  "stencil.airbyteDescription": "Open-source ELT connectors that copy SaaS and database tables into a warehouse.",
  "stencil.snowflakeSnowpipeDescription":
    "Loads rows into Snowflake tables continuously, e.g. from the Snowflake Kafka connector.",
  "stencil.subtitleLoader": "loader",
  "stencil.genericReverseEtlName": "Reverse ETL",
  "stencil.genericReverseEtlDescription":
    "Syncs warehouse tables back to operational tools and topics (Hightouch, Census).",
  "stencil.subtitleSync": "sync",
  "stencil.gcpCloudStorageDescription": "Object storage buckets on Google Cloud.",
  "stencil.lookerDescription": "BI dashboards and a semantic model.",
  "stencil.tableauDescription": "BI dashboards and visual analytics.",
  "stencil.awsRoute53Description": "DNS with health checks and latency, weighted or failover routing across regions.",
  "stencil.azureTrafficManagerDescription": "DNS-based global traffic routing with endpoint health checks.",
  "stencil.subtitleGlobalRouting": "global routing",
  "stencil.gcpCloudLoadBalancingDescription": "Global anycast load balancer in front of regional backends.",
  "stencil.subtitleGlobalLB": "global LB",
  "stencil.genericEventStoreName": "Event Store",
  "stencil.genericEventStoreDescription":
    "Append-only log of domain events per aggregate; projections subscribe and catch up.",
  "stencil.subtitleEventStore": "event store",
  "stencil.genericProjectionName": "Projection",
  "stencil.genericProjectionDescription": "Builds a read model from events. Rebuild it any time by replaying the log.",
  "stencil.subtitleProjection": "projection",
  "stencil.genericSagaName": "Saga Orchestrator",
  "stencil.genericSagaDescription": "Coordinates a multi-step transaction and runs compensating steps when one fails.",
  "stencil.subtitleSaga": "saga",
  "stencil.genericRateLimiterName": "Rate Limiter",
  "stencil.genericRateLimiterDescriptionV2":
    "Caps throughput with a token bucket; requests over the rate you set are rejected.",
  "stencil.subtitleRateLimit": "rate limit",
  "stencil.vendorGeneric": "Generic",
  "stencil.vendorClient": "Client",
  "stencil.unknownName": "Unknown",
  "stencil.unknownDescription": "Stencil not found in this version of the catalog.",
  "admission.targetEndpoint": "Target endpoint",
  "admission.wholeNode": "Whole node",
  "admission.missingEndpoint": "Missing endpoint ({id})",
  "admission.searchEndpoints": "Find by method, path or ID",
  "admission.endpointRange": "Endpoints {first}–{last} of {count}",
  "admission.previousEndpoints": "Previous endpoints",
  "admission.nextEndpoints": "Next endpoints",
  "admission.endpointLocked": "Exit slow motion or finish editing the simulation to change the target.",
  "admission.preset": "Preset",
  "admission.measured": "Measured workload",
  "admission.rate": "Requests/s (local)",
  "admission.concurrency": "Concurrent calls",
  "admission.allocation": "Allocated concurrency",
  "admission.latency": "Mean duration (ms)",
  "admission.endpointInvalid": "Connection {id}: endpointId must be nonempty text of at most 200 characters.",
  "admission.invalidNumber": "Enter a number from {min} to {max}{step}. Kept: {value}.",
  "admission.step": " in steps of {step}",
  "admission.errors": "Errors (%)",
  "admission.zeroCapacity": "No admission capacity · {rate} rejected",
  "admission.zeroHeadline": "{label} rejects every call",
  "admission.zeroDetail":
    "The configured concurrency or quota budget admits no calls. Increase the limiting budget or reduce calls.",
  "admission.mixed": "Mixed",
  "admission.unknownShort": "Unknown",
  "admission.unknown": "Limits unknown; enter measured or contracted values.",
  "admission.assumption": "Duration and unspecified burst behaviour are assumptions.",
  "admission.scope": "Shared account budget",
  "admission.increase": "Increase allocation",
  "admission.reduce": "Reduce calls",
  "admission.rejected": "Rejected",
  "admission.scaling": "Scaling",
  "admission.fixed": "Fixed",
  "admission.auto": "Auto (instant scaling assumption)",
  "admission.autoMode": "Auto",
  "admission.source": "Vendor source · checked {date}",
  "admission.summary": "{name}: {capacity}; {offered} incoming.",
  "admission.rejectEstimate": "{rate} may be rejected.",
  "admission.model": "p3 · managed admission",
  "examples.browse": "Browse examples…",
  "examples.intro": "Explore a system, then make it your own. Your first edit saves a copy.",
  "examples.search": "Search examples",
  "examples.shows": "Shows",
  "examples.allFeatures": "All features",
  "examples.empty": "No examples match. Try another search or feature.",
  "examples.run": "Run it",
  "examples.openNamed": "Open {title}",
  "examples.partitions": "Partitions",
  "examples.rateLimits": "Rate limits",
  "examples.networkDevices": "Network devices",
  "examples.autoscaling": "Autoscaling",
  "examples.routing": "Routing",
  "tutorials.handoff.finished": "You've finished the syllabus",
  "tutorials.handoff.all": "All tutorials",
  "tutorials.handoff.logged": "Logged",
  "tutorials.handoff.loggedToday": "Logged · today",
  "tutorials.handoff.loggedDate": "Logged · {date}",
  "tutorials.handoff.chapterComplete": "Chapter {chapter} complete",
  "tutorials.handoff.chapterProgress": "Chapter {chapter} · {done} of {total}",
  "tutorials.handoff.sealEarned": "Seal earned: {name}",
  "tutorials.handoff.start": "Start {number}",
  "tutorials.handoff.pickChapter": "Pick another chapter",
  "tutorials.handoff.stay": "Stay on this diagram",
  "tutorials.syllabus.seals": "Seals",
  "tutorials.syllabus.more": "More tutorial options",
  "tutorials.syllabus.startHere": "Start here: {number}",
  "tutorials.syllabus.resume": "Continue where you left off",
  "tutorials.syllabus.resumeStep": "{chapter} · Step {step} of {total}: {title}",
  "tutorials.syllabus.resumeIntro": "{summary} · {minutes} min",
  "tutorials.syllabus.finished": "The whole syllabus, finished.",
  "tutorials.syllabus.reviewAny": "Every lesson is still here to review. Open any chapter.",
  "tutorials.syllabus.chapter": "Chapter {number}",
  "tutorials.syllabus.count": "{done} of {total}",
  "tutorials.syllabus.minutesLeft": "{minutes} min left",
  "tutorials.syllabus.chapterNote":
    "{count, plural, one {# lesson} other {# lessons}} · about {minutes} min · suggested order; open any lesson at any time",
  "tutorials.syllabus.resetChapter": "Reset this chapter…",
  "tutorials.syllabus.browserOnly": "Progress is saved in this browser only.",
  "tutorials.syllabus.done": "Done",
  "tutorials.syllabus.going": "In progress",
  "tutorials.syllabus.notStarted": "Not started",
  "tutorials.syllabus.doneDate": "Done · {date}",
  "tutorials.syllabus.step": "Step {step} of {total} · Continue",
  "tutorials.syllabus.lessonMeta": "{minutes} min · Level {level}",
  "tutorials.syllabus.openLesson": "{action} {number} {title}, {state}: {status}",
  "tutorials.syllabus.undoUnavailable": "Tutorial progress changed since the reset. Undo is no longer available.",
  "tutorials.syllabus.review": "Review",
  "tutorials.syllabus.sealEarned": "Seal earned",
  "tutorials.syllabus.notEarned": "Not yet earned",
  "tutorials.syllabus.earnedCount": "{count} of 7 earned",
  "tutorials.syllabus.whole": "The whole syllabus",
  "tutorials.syllabus.earnedDate": "Earned {date}",
  "tutorials.syllabus.notYet": "Not yet · {done} of {total}",
  "tutorials.syllabus.sealName": "{name}: {status}",
  "tutorials.syllabus.chapterCriterion": "Finish all {count} lessons in Chapter {chapter}.",
  "tutorials.syllabus.sealsLegend":
    "A seal is solid once earned and dashed until then. A lesson with a new version asks to be redone, but an earned seal keeps its date.",
  "tutorials.syllabus.reset": "Reset progress…",
  "tutorials.syllabus.resetTitle": "Reset tutorial progress",
  "tutorials.syllabus.resetIntro":
    "Finished lessons, saved steps and affected seals will be forgotten. Your diagrams and settings aren't touched.",
  "tutorials.syllabus.resetScope": "What to reset",
  "tutorials.syllabus.everything": "Everything",
  "tutorials.syllabus.oneChapter": "One chapter",
  "tutorials.syllabus.currentLesson": "The current lesson: {title}",
  "tutorials.syllabus.resetCounts":
    "{done, plural, one {# finished lesson} other {# finished lessons}}, {going} in progress and {seals, plural, one {# seal} other {# seals}} will be reset.",
  "tutorials.syllabus.resetUndoHint": "You can undo this straight after, from the message that confirms it.",
  "tutorials.syllabus.resetAllButton": "Reset everything",
  "tutorials.syllabus.resetChapterButton": "Reset Chapter {number}",
  "tutorials.syllabus.resetLessonButton": "Reset this lesson",
  "tutorials.syllabus.resetDone": "Tutorial progress reset.",
  "tutorials.syllabus.undo": "Undo",
  "tutorials.syllabus.blurbBasics": "Draw, connect and document a diagram.",
  "tutorials.syllabus.blurbBlocks": "Common architecture patterns, built and run Live.",
  "tutorials.syllabus.blurbSimulation": "Go Live: rates, readouts, traces and faults.",
  "tutorials.syllabus.blurbWaiting": "Where the time goes when calls wait on each other.",
  "tutorials.syllabus.blurbResilience": "Retries, limits and breakers when things fail.",
  "tutorials.syllabus.blurbStudies": "Open-ended designs against real constraints.",
  "tutorials.section": "Tutorials",
  "tutorials.exampleChip": "Tutorial",
  "tutorials.learnRetries": "Learn: retries, 4 min",
  "tutorials.learnWaiting": "Learn: waiting threads, 4 min",
  "tutorials.tutorial": "Tutorial",
  "tutorials.meta": "{track} · {minutes, plural, one {# minute} other {# minutes}}",
  "tutorials.trackBasics": "Basics: drawing",
  "tutorials.trackBlocks": "Building blocks",
  "tutorials.trackSimulation": "Simulation basics",
  "tutorials.trackWaiting": "Waiting & threads",
  "tutorials.trackResilience": "Resilience",
  "tutorials.trackStudies": "Design studies",
  "tutorials.start": "Start",
  "tutorials.resume": "Continue from step {step}",
  "tutorials.startOver": "Start over",
  "tutorials.stepOf": "Step {step} of {total}",
  "tutorials.steps": "Tutorial steps",
  "tutorials.stepDone": "{title} (done)",
  "tutorials.showMe": "Show me",
  "tutorials.skip": "Skip step",
  "tutorials.skipTitle": "Do this step for me",
  "tutorials.highlights": "Highlights",
  "tutorials.highlightsTitle": "Point at where to click",
  "tutorials.restart": "Restart",
  "tutorials.exit": "Exit tutorial",
  "tutorials.coach.hide": "Fold the instructions",
  "tutorials.coach.show": "Unfold the instructions",
  "tutorials.sandbox": "Practice diagram: nothing here is saved.",
  "tutorials.finished": "Tutorial complete",
  "tutorials.done": "Done",
  "tutorials.announceStep": "Step {step} of {total}: {title}. {goal}",
  "tutorials.loading": "Loading the tutorial…",
  "tutorials.examplesLink": "New here? Learn by doing, a few minutes at a time.",
  "tutorials.openTutorials": "Open Tutorials",
  "tutorials.paletteKeywords": "tutorials learn",
  "tutorials.viewIntro":
    "Short, guided lessons, each on a practice diagram of its own: your diagrams stay as they are.",
  "tutorials.continue": "Continue",
  "tutorials.youWill": "What you'll do",
  "tutorials.notNow": "Not now",
  "tutorials.nearMiss": "Almost: this tutorial expects the name <b>{expected}</b> (you typed “{typed}”).",
  "tutorials.useExpected": "Use {expected}",
  "tutorials.demoFailed": "That demonstration could not finish. Keep your edits, then Retry or Exit.",
  "tutorials.finishAnnotation": "Press Escape or Ctrl/Cmd+Enter to finish editing.",
  "tutorials.targetUnavailable": "Target out of view · follow the instruction or use Show me.",
  "tutorials.finishUp": "Nearly there: press Enter, or click away, to finish.",
  "tutorials.unknown": "There's no tutorial called “{id}”.",
  "tutorials.mobileApi.title": "A mobile app talks to an API",
  "tutorials.mobileApi.diagramTitle": "My first live diagram",
  "tutorials.mobileApi.apiName": "Orders API",
  "tutorials.mobileApi.addAppTitle": "Add a mobile app",
  "tutorials.mobileApi.addAppGoal": "Click Add, then search for “{word}” and choose Mobile App.",
  "tutorials.mobileApi.addAppTipSearch": "Type “{word}” here",
  "tutorials.mobileApi.addAppTipItem": "Click to add it",
  "tutorials.mobileApi.addAppTipRail": "Open the stencils",
  "tutorials.mobileApi.addAppHint":
    "A click adds the stencil in the middle of the canvas. You can also drag it where you want it.",
  "tutorials.mobileApi.addAppDone": "That's your client: it starts the requests.",
  "tutorials.mobileApi.addApiTitle": "Add the API it calls",
  "tutorials.mobileApi.connectTitle": "Connect them",
  "tutorials.mobileApi.connectGoal": "Drag from the dot on the Mobile App's right side onto the service.",
  "tutorials.mobileApi.connectTip": "Drag from this dot onto the service",
  "tutorials.mobileApi.connectHint":
    "Every side of a node has a dot. Drop on the other node's body and the line picks the best side by itself.",
  "tutorials.mobileApi.connectDone":
    "The solid line is a Request: the app waits for a reply. A dashed line is a Message: nobody waits.",
  "tutorials.mobileApi.nameTitle": "Name the API",
  "tutorials.mobileApi.nameGoal": "Name the service “{name}”: double-click it, then type the name in Label.",
  "tutorials.mobileApi.nameTipLabel": "Type the name, then press Enter",
  "tutorials.mobileApi.nameTipNode": "Double-click to open its properties",
  "tutorials.mobileApi.nameHint":
    "Double-click opens the property sheet with the name selected, so typing replaces it.",
  "tutorials.mobileApi.nameDone": "Names show on the canvas, in exports and in Live's readouts.",
  "tutorials.mobileApi.liveTitle": "Go live",
  "tutorials.mobileApi.liveGoal": "Choose {live} in the top bar, or press {key}.",
  "tutorials.mobileApi.liveTip": "Press Live",
  "tutorials.mobileApi.liveHint":
    "Live sends traffic from every client at its rate. A Mobile App starts at 2 requests a second.",
  "tutorials.mobileApi.liveDone": "You're live: the app is sending requests.",
  "tutorials.mobileApi.watchTitle": "Watch requests flow",
  "tutorials.mobileApi.watchGoal":
    "Each moving dot is a request. Watch {name} handle 10 of them, and hover it to see its numbers.",
  "tutorials.mobileApi.watchTip": "Hover for its numbers",
  "tutorials.mobileApi.watchHint":
    "The badge under a node is its throughput. Hovering shows what it handled, what failed and how long it took.",
  "tutorials.mobileApi.example": "Open the Kafka order pipeline",
  "tutorials.webhooks.title": "Webhooks survive an outage",
  "tutorials.webhooks.runTitle": "Run the outage simulation",
  "tutorials.webhooks.runGoal": "Press Live, then pick “Database outage, then replay” in the simulation picker.",
  "tutorials.webhooks.runDone": "A saved simulation replays the same traffic and faults with its saved seed.",
  "tutorials.webhooks.noteTitle": "Read the paused note",
  "tutorials.webhooks.noteDone": "A paused note gives you time to read before the simulation carries on.",
  "tutorials.webhooks.expectTitle": "Watch an expectation pass",
  "tutorials.webhooks.expectGoal": "Watch the “Webhooks are parked, not dropped” expectation chip turn green.",
  "tutorials.webhooks.expectDone": "Expectation chips check the outcome of a simulation as it runs.",
  "tutorials.fanout.title": "Filter a notification channel",
  "tutorials.fanout.runTitle": "Run the SMS outage",
  "tutorials.fanout.runGoal": "Press Live, then pick “SMS provider outage” in the simulation picker.",
  "tutorials.fanout.runDone": "Each notification channel has its own queue and sending capacity.",
  "tutorials.fanout.watchTitle": "Watch SMS wait",
  "tutorials.fanout.watchGoal": "Read the outage note, press Continue, and watch the SMS queue's lag grow.",
  "tutorials.fanout.watchDone": "Pausing a sender leaves messages waiting in its queue.",
  "tutorials.fanout.filterTitle": "Filter the SMS connection",
  "tutorials.fanout.filterGoal":
    "Double-click the router's connection to the SMS queue, open Messages, then pick {messageType} under Only pass.",
  "tutorials.partitions.title": "Partitions limit consumers",
  "tutorials.partitions.idleTitle": "Read idle consumers",
  "tutorials.partitions.idleGoal":
    "Hover over Kafka readers and read how many replicas are idle. Press Done when you have read it.",
  "tutorials.partitions.idleDone": "A consumer group can use at most one replica per partition.",
  "tutorials.partitions.editTitle": "Set six partitions",
  "tutorials.partitions.editGoal":
    "Double-click the Kafka topic, open Simulation, set Partitions to 6, then press Enter.",
  "tutorials.partitions.editDone": "More partitions let more replicas in the same consumer group work at once.",
  "tutorials.partitions.rerunTitle": "Rerun with more partitions",
  "tutorials.partitions.rerunDone": "A saved simulation applies its own setup: this one uses eight partitions.",
  "tutorials.outbox.title": "Trace an outbox and saga",
  "tutorials.outbox.traceTitle": "Trace a Message",
  "tutorials.outbox.traceGoal": "Press Live, open Live ⋯, pick Trace a message, then Next message.",
  "tutorials.outbox.traceDone": "Trace a message follows one Message through its journey.",
  "tutorials.outbox.happyTitle": "Run the happy path",
  "tutorials.outbox.happyGoal": "Pick “Twenty checkouts, happy path” in the simulation picker.",
  "tutorials.outbox.readTitle": "Read the happy path",
  "tutorials.outbox.readGoal": "Read the paused note, press Continue, then press Done to move on.",
  "tutorials.outbox.happyDone": "The saved happy path shows the same checkout with repeatable traffic.",
  "tutorials.outbox.declineTitle": "Watch compensation",
  "tutorials.outbox.declineDone": "A simulation's narration shows where a saga compensates for a declined payment.",
  "tutorials.dependencies2.title": "Document a secret setting",
  "tutorials.dependencies2.showTitle": "Show Dependencies",
  "tutorials.dependencies2.showGoal": "Right-click the canvas, open Show and turn on Dependencies.",
  "tutorials.dependencies2.addTitle": "Add a setting",
  "tutorials.dependencies2.addGoal": "Click the API's Config connection. In Settings, add {setting} on a new line.",
  "tutorials.dependencies2.addDone": "Settings document the keys a service reads over its Config dependency.",
  "tutorials.dependencies2.secretTitle": "Mark the setting secret",
  "tutorials.dependencies2.secretGoal": "Click the unlocked icon beside {setting} to mark it secret.",
  "tutorials.dependencies2.secretDone": "A locked setting documents a secret reference without storing its value.",
  "routing.tableHeading": "Route table",
  "routing.mixHeading": "Traffic mix",
  "routing.dormantTable":
    "A route table is kept in the file, but this stencil doesn't route HTTP requests, so it doesn't change the run.",
  "routing.dormantMix": "A traffic mix is kept in the file, but only a source sends one, so it doesn't change the run.",
  "routing.markerCircle": "circle",
  "routing.markerSquare": "square",
  "routing.markerDiamond": "diamond",
  "routing.markerTriangle": "triangle",
  "routing.colourOrange": "orange",
  "routing.colourSkyBlue": "sky blue",
  "routing.colourGreen": "green",
  "routing.colourYellow": "yellow",
  "routing.colourBlue": "blue",
  "routing.colourVermilion": "vermilion",
  "routing.colourPurple": "purple",
  "routing.look": "{colour} {marker}",
  "routing.entryFormat": "Write one per line, as name{separator}value.",
  "routing.method": "Method",
  "routing.path": "Path",
  "routing.host": "Host",
  "routing.headers": "Headers",
  "routing.query": "Query",
  "routing.routeName": "Name",
  "routing.usedBy": "Used by {places}",
  "routing.unused": "Not used yet",
  "routing.optional": "Optional",
  "routing.addRoute": "Add route",
  "routing.cancel": "Cancel",
  "routing.methods": "Methods",
  "routing.anyMethod": "Any method",
  "routing.pathMatch": "Path match",
  "routing.anyPath": "Any path",
  "routing.exact": "Exact",
  "routing.prefix": "Starts with",
  "routing.template": "Template",
  "routing.hosts": "Hosts",
  "routing.sendTo": "Send to",
  "routing.weightOf": "Weight for {target}",
  "routing.rateLimit": "Rate limit (requests/s)",
  "routing.noLimit": "No limit",
  "routing.addRoutes": "Add routes…",
  "routing.addRoutesHint":
    "A route table sends each request by its method and path. It starts with a Default that keeps today's connections.",
  "routing.movedTo": "Moved to {position, number} of {count, number}.",
  "routing.tableLabel": "Route table, first match wins",
  "routing.order": "Order",
  "routing.match": "Match",
  "routing.split": "Split",
  "routing.shadowed": "Rule {rule, number} never matches: rule {by, number} catches everything it would.",
  "routing.ruleName": "Rule name",
  "routing.moveUp": "Move up",
  "routing.moveDown": "Move down",
  "routing.deleteRule": "Delete rule",
  "routing.ruleRemoved": "Rule {rule, number} deleted.",
  "routing.last": "Last",
  "routing.default": "Default",
  "routing.reject404": "Reject 404",
  "routing.rejectHint": "Requests no rule matches are rejected, never sent elsewhere.",
  "routing.forward": "Send to connections",
  "routing.weightsHint":
    "Weights split a rule's requests; a target that's down keeps its share, so an outage stays visible.",
  "routing.addRule": "Add rule",
  "routing.ruleAdded": "Rule {rule, number} added.",
  "routing.removeTable": "Remove route table",
  "routing.tableRemoved": "Route table removed: requests are shared across its connections again.",
  "routing.undo": "Undo",
  "routing.noConnections": "Connect this node to a service first: rules send requests over its connections.",
  "routing.addMix": "Add traffic mix…",
  "routing.addMixHint": "A traffic mix sends several request routes from this source, each with its share or rate.",
  "routing.mixMode": "Mix by",
  "routing.shares": "Share",
  "routing.rates": "Rate",
  "routing.totalShares": "Total {rate}: this source's Rate, under Simulation",
  "routing.totalRates": "Total {rate}: the sum of the rows",
  "routing.mixLabel": "Traffic mix",
  "routing.route": "Route",
  "routing.share": "Share %",
  "routing.rate": "req/s",
  "routing.actions": "Actions",
  "routing.shareOf": "Share of {route}",
  "routing.rateOf": "Requests per second for {route}",
  "routing.removeRow": "Remove from the mix",
  "routing.removeRowOf": "Remove {route} from the mix",
  "routing.sharesOff": "The shares add up to {sum}%, not 100%: not saved yet.",
  "routing.normalize": "Scale to 100%",
  "routing.removeMix": "Remove traffic mix",
  "routing.mixRemoved": "Traffic mix removed: this source's requests have no route again.",
  "routing.callsRoute": "Request route",
  "routing.noAddress": "None",
  "routing.edgeRules":
    "{count, plural, one {# route rule sends here: {rules}} other {# route rules send here: {rules}}}",
  "routing.edgeNoRules": "No route rule sends here.",
  "routing.routesHeading": "Request routes",
  "routing.search": "Search routes",
  "routing.counts": "{sent} sent · {done} completed · {refused} rejected",
  "routing.deleteUsed": "In use: remove it from mixes and connections first.",
  "routing.deleteRoute": "Delete route",
  "routing.showAll": "Show all {count, number}",
  "routing.legendUnits": "Counts are real requests in this run, not dots on screen.",
  "routing.targetsGone":
    "{routers} sends requests over this connection in its route table. {rules, plural, =0 {Remove it from the table first.} one {Removing it there also removes # rule left with nowhere to send.} other {Removing it there also removes # rules left with nowhere to send.}}",
  "routing.removeTargets": "Remove from route table",
  "routing.ruleNumber": "rule {n, number}",
  "routing.explainRoutes": "By request route: {routes}.",
  "routing.explainRoute": "{route} {rate}",
  "routing.explainRefused": "The route table rejects {rate} with 404: {routes}.",
  "routing.unaddressed": "no address",
  "routing.splitShare": "{share, number, percent} split",
  "routing.notFound": "no route: rejected 404",
  "routing.noTarget": "no eligible connection: rejected 404",
  "routing.tableNotCopied": "The copy of {routers} has no route table: not all of its connections were copied.",
  "routing.matchMore": "Host, headers and query",
  "routing.rateLimitFold": "Rate limit",
  "routing.ruleNamed": "rule {n, number} ({name})",
  "routing.ruleRow": "Rule {n, number}: {match}, sends to {targets}, {split}.",
  "routing.defaultRow": "Default: sends to {targets}, {split}.",
  "routing.moreTargets": "{target} +{count, number}",
  "routing.ruleDeleted": "Rule {rule, number} deleted.",
  "routing.newRouteMenu": "New route…",
  "routing.shortcutReorder": "Move a route rule up or down",
  "routing.explainThrottled": "Route rate limits reject {rate} with 429: {routes}.",
  "examples.themeStreaming": "Event streaming",
  "examples.themeData": "Data & AI",
  "examples.themeCloud": "Cloud apps",
  "examples.themeIntegration": "Integration",
  "examples.themeReliability": "Reliability",
  "examples.themeSystems": "Full systems",
  "autoscaling.cpuBudget":
    "Too much simultaneous CPU work. New messages are waiting. Reduce traffic or restart with smaller fleets or less startup jitter.",
  "autoscaling.budget": "Resource lifecycle budget exceeded: {limit, number}. Reduce configured fleets or Capacity ×.",
  "autoscaling.bindingInvalid":
    "This edit would break a scaling source. Change or disable the affected node or saved-simulation policy first.",
  "autoscaling.bindingRequired":
    "Connect a compatible broker and consumer group, then choose its source in Advanced. This preset is not saved until a source is selected.",
  "autoscaling.useLesson": "Use service workload lesson",
  "autoscaling.kedaPreset": "KEDA {broker} worker",
  "autoscaling.brokerTarget": "Target (messages per worker)",
  "autoscaling.source": "Broker source",
  "autoscaling.sourceHint": "Observes {name} · {group}",
  "autoscaling.polling": "Polling interval (ms)",
  "autoscaling.cooldown": "Cooldown to zero (ms)",
  "autoscaling.initialCooldown": "Initial cooldown (ms)",
  "autoscaling.activation": "Activation threshold (strictly greater than)",
  "autoscaling.kedaReason":
    "{reason, select, activation {Active trigger; starting workers} inactive {Inactive; scale to zero} cooldown {Waiting for cooldown to zero} partitions {Limited by Kafka partitions} fallback {Metric unavailable; using fallback} other {Waiting for a trigger}}",
  "autoscaling.kedaTiming":
    "At {rate}/s, up to {lag} messages arrive before the {poll} s poll, plus {startup} s startup. Lower polling interval or raise minimum replicas. This is a configured estimate.",
  "autoscaling.kedaObserved":
    "Broker metric: {metric} messages · activation {active, select, true {active} other {inactive}} · zero eligible at {time} s.",
  "autoscaling.unmeasured":
    "Imported resource requests and limits are known; CPU and memory per message are unmeasured. Choose a workload lesson before resource predictions.",
  "importDetail.scalingUnsupported": "Scaling is not simulated: {reason}. Choose a supported preset.",
  "importDetail.scalingReason":
    "{reason, select, job {Job execution is not simulated} conflict {Controller ownership is ambiguous; choose one policy} container {Multi-container resources need an explicit workload lesson} bounds {Settings exceed simulator bounds} binding {An exact local broker, group and known history are required} visibility {Delayed broker visibility is not simulated} version {The imported API version is unsupported} fields {Unsupported fields require a deliberate policy choice} other {This metric or scaling mode is unsupported}}",
  "importDetail.scalingMapped":
    "Executable {kind} policy imported. Controller timings and workload costs are assumptions; inspect Advanced.",
  "autoscaling.lesson": "HPA service",
  "autoscaling.unsupported": "Scaling is not simulated for this policy. Choose a supported preset.",
  "autoscaling.min": "Minimum replicas",
  "autoscaling.peak": "Peak replicas",
  "autoscaling.max": "Maximum replicas",
  "autoscaling.cpuTarget": "CPU target (% of request)",
  "autoscaling.memoryTarget": "Memory target (% of request)",
  "autoscaling.assumption": "Workload assumption; measure your service.",
  "autoscaling.metric": "Metric",
  "autoscaling.memory": "Memory",
  "autoscaling.cpuCost": "CPU per message (CPU-ms)",
  "autoscaling.cpuRequest": "CPU request (m)",
  "autoscaling.cpuLimit": "CPU limit (m)",
  "autoscaling.cpuAvailable": "Available CPU assumption (m)",
  "autoscaling.baseline": "Baseline memory (MiB)",
  "autoscaling.memoryCost": "Memory per in-flight message (MiB)",
  "autoscaling.memoryRequest": "Memory request (MiB)",
  "autoscaling.memoryLimit": "Memory limit (MiB)",
  "autoscaling.startup": "Startup delay (ms)",
  "autoscaling.grace": "Termination grace (ms)",
  "autoscaling.initial": "Initially ready replicas",
  "autoscaling.sync": "Sync period (ms)",
  "autoscaling.tolerance": "Tolerance (ratio)",
  "autoscaling.window": "Metric window (ms)",
  "autoscaling.upWindow": "Scale-up stabilization (ms)",
  "autoscaling.downWindow": "Scale-down stabilization (ms)",
  "autoscaling.exclusions": "Queued payloads, caches, GC, sidecars and startup CPU spikes are not estimated.",
  "autoscaling.workload": "Workload",
  "autoscaling.counts":
    "Desired: {desired, number} · Ready: {ready, number} · Starting: {starting, number} · Draining: {draining, number}",
  "autoscaling.cpu": "CPU: {value}% of request",
  "autoscaling.memoryValue": "Memory: {value}% of limit",
  "autoscaling.unsafe": "Memory limit exceeded; OOM/restart not simulated.",
  "autoscaling.maxReached": "Max reached",
  "autoscaling.why": "Wants {raw, number}; desired {desired, number}. Next evaluation: {next} s.",
  "autoscaling.reason":
    "{reason, select, target {Target} tolerance {Within tolerance} missing {Missing or unready samples: keeping capacity} stabilization {Keeping the rolling recommendation} policy {Limited by scaling policy} max {Maximum reached} override {Fixed override; resume autoscaling to continue} other {Unknown}}",
  "autoscaling.needed":
    "Target requires {count, number}; maximum {max, number}. Verify startup and other limits before raising the maximum.",
  "autoscaling.baselineRisk": "Baseline memory exceeds the target. More replicas cannot reduce it.",
  "autoscaling.rows": "Per-replica resources",
  "autoscaling.estimated": "Sampled per-replica values are estimates.",
  "autoscaling.page": "Page {page, number}",
  "autoscaling.state": "{state, select, ready {Ready} starting {Starting} draining {Draining} other {Unknown}}",
  "autoscaling.chart": "Replica count over simulation time: ready (solid), desired (dashed).",
  "autoscaling.upgrade": "Preview resources and HPA model",
  "autoscaling.model": "p3-a1 · resources and HPA",
  "autoscaling.upgradeHint":
    "Preserves current workloads and saved actions. Resource costs are added only when you choose a lesson.",
  "autoscaling.checkTitle": "{name}: resource planning",
  "autoscaling.checkMemory": "Configured peak memory exceeds the limit. OOM/restart is not simulated.",
  "autoscaling.checkInvalid": "HPA needs valid resource requests and a compatible workload. Review Advanced settings.",
  "autoscaling.checkMax":
    "HPA needs {needed, number} at target; maximum {max, number}. Startup and partition limits still apply.",
  "autoscaling.checkWhy": "Configured resource assumptions; this is a steady-state estimate, not a burst guarantee.",
  "autoscaling.whyLabel": "Why",
  "autoscaling.badge": "Ready: {ready, number} → Desired: {desired, number}",
  "autoscaling.modelRequired": "Resources and HPA require the p3-a1 model. Preview the model upgrade first.",
  "autoscaling.absoluteTarget": "Target ({unit})",
  "autoscaling.stateLabel": "State",
  "autoscaling.cpuColumn": "CPU (% of request)",
  "autoscaling.memoryColumn": "Memory (% of limit)",
  "autoscaling.policy": "HPA behaviour (JSON)",
  "autoscaling.invalidPolicy": "Invalid policy; previous settings retained.",
  "autoscaling.startingBadge": "Ready: {ready, number} · Starting: {starting, number}",
  "autoscaling.drainingBadge": "Ready: {ready, number} · Draining: {draining, number}",
  "autoscaling.busyName": "Busy threads (modelled custom metric)",
  "autoscaling.busyTarget": "Busy threads (% of threads per pod)",
  "autoscaling.busyAverage": "Busy threads per pod",
  "autoscaling.busyUnit": "Target unit",
  "autoscaling.noPodMetric": "No pod metric",
  "autoscaling.ecsBusyUnsupported":
    "Busy threads is a modelled HPA or KEDA metric. ECS custom metrics are unsupported.",
  "autoscaling.scaleBusy": "Scale on busy threads",
  "autoscaling.planBusy":
    "In “{simulation}”, most of its threads are waiting on calls, rather than working, so CPU stays low. Scale on busy threads instead. A rerun had a smaller backlog.",
  "examples.cacheStampedeSummary": "One fetch per item",
  "cache.rules": "Cache rules",
  "examples.blackFridaySummary": "The edge answers repeat requests.",
  "inspector.addDescription": "Add description…",
  "planning.routeCount": "{count, plural, one {# rule} other {# rules}}",
  "cache.ruleCount": "{count, plural, one {# rule · checked after routing} other {# rules · checked after routing}}",
  "cache.matchSummary": "Match: {match}",
  "cache.editMatch": "Edit match",
  "cache.ruleActions": "Rule actions",
  "cache.analysisLimit": "Expected hits aren't available for this large diagram. Run Live to measure this rule.",
  "cache.analysisPending": "Calculating Expected…",
  "cache.expectedNotCached": "Not cached: all {rate} reach {origin}",
  "cache.ruleNoRequests": "{name}: No requests yet",
  "cache.ruleNotCached": "{name}: Not cached · {count} requests since restart. Configured destinations: {origin}.",
  "cache.keptAway": "Requests kept away from {node}: {rate} (origin offload over 10 s)",
  "cache.keptAwayAggregate": "Requests kept away from services behind this cache: {rate} (origin offload over 10 s)",
  "cache.requestsRate": "{rate} requests/s",
  "cache.perSecond": "{rate}/s",
  "cache.milliseconds": "{value} ms",
  "cache.zeroLookup": "0 ms modelled lookup",
  "cache.p95Hint": "95 of 100 requests finish within this time.",
  "cache.enable": "Enable caching",
  "cache.enabled": "Enabled caching",
  "cache.technicalDetails": "Technical details",
  "cache.capacityDetails":
    "These capacity limits are unchanged or unknown. Unknown means the model has no finite capacity limit for this node.",
  "cache.originalUnchanged":
    "Your diagram keeps its current behaviour. Only the downloaded older file loses these rules.",
  "cache.coalescingAction": "{mode, select, perRequest {Fetch per request} other {One fetch per item}}",
  "cache.herdEvent": "{node}: {count, plural, one {# fetch} other {# fetches}} in flight for one {rule} item",
  "cache.expires": "When an item expires",
  "cache.staleWindow": "Serve stale for",
  "cache.off": "Off",
  "cache.staleMs": "Stale window (ms)",
  "cache.staleHint": "Answer from the expired copy while one fetch refreshes it.",
  "cache.staleTradeoff":
    "Readers may receive old data while it refreshes. Choose this only where that loss of freshness is acceptable.",
  "cache.clearingAction": "Cache action",
  "cache.deployEmpty": "Deploy · empty the cache",
  "cache.deployKeep": "Deploy · keep expired copies (soft purge)",
  "cache.keepExpired": "Keep expired copies (soft purge)",
  "cache.staleAction": "Serve stale while refreshing",
  "cache.staleTrace": "Stale copy served · refreshing in the background",
  "cache.purge": "Purge",
  "cache.purged": "{name} cache purged",
  "cache.softPurge": "Soft purge",
  "cache.deploy": "Deploy",
  "cache.coldCache": "Cold cache",
  "cache.purgeRule": "Rule",
  "cache.missingPurgeRule":
    "Timeline step {step}: cache rule “{rule}” is unavailable. Choose an available rule or remove this step.",
  "cache.allRules": "All rules",
  "cache.ruleRange": "Rules {from}–{to}",
  "cache.hardPurge": "Empty the cache",
  "cache.needsRules": "needs cache rules",
  "cache.purgeHint": "Instant. In-flight fetches still return; there is nothing to clear.",
  "cache.softPurgeHint": "Without a stale window, soft purge empties the cache too.",
  "cache.purgeWindow": "{label} was purged",
  "cache.coldLesson": "After the purge or deploy, {origin} received up to {rate} requests/s. {recovery}",
  "cache.coldTailLesson":
    "The hard purge emptied the cache. {origin} is still far behind at the end of this run. Refilling a cold tail of {items} items can take minutes. Soft purge keeps stale copies serving while they refresh.",
  "cache.coldRecovered":
    "Hits returned above 80% after {seconds} s as frequently requested items recovered. This does not mean every item has been refilled.",
  "cache.coldUnrecovered": "Hits have not returned above 80% yet.",
  "cache.afterPurge": "{detail} After {node}'s purge {seconds} s ago.",
  "cache.coalesceHint": "Many CDNs collapse requests like this by default.",
  "cache.stampedeChip": "⚡ Stampede",
  "cache.pill":
    "⚡ {mode, select, held {1 fetch · {count, plural, one {# waiting} other {# waiting}}} other {{count, plural, one {# fetch} other {# fetches}} for one item}}",
  "cache.pillTitle":
    "Item #{item}: {mode, select, held {one fetch to {origin} serves {count, plural, one {# waiting request} other {# waiting requests}}} other {expired {seconds} s ago; {count, plural, one {# fetch is} other {# fetches are}} in flight to {origin}}}.",
  "cache.stampedeHeadline": "A hot item's expiry floods {origin}",
  "cache.stampedeDetail":
    "{node}'s {rule} item expired and {count, plural, one {# request went} other {# requests went}} to {origin} before the first reply.",
  "cache.itemMetric": "fetches in flight for one item",
  "cache.stampedeLesson":
    "{rule} expiring sent {count, plural, one {# request} other {# requests}} to {origin} at once. One fetch per item sends 1.",
  "cache.coalesced":
    "{mode, select, waiting {Waiting for another request's fetch of the same item} other {{count, plural, one {# request shared another fetch} other {# requests shared another fetch}}}}",
  "cache.rulesHint":
    "Checked after routing. A hit answers here; a miss goes to the origin — the service behind the cache — and fills the cache.",
  "cache.addRules": "Add cache rules…",
  "cache.when": "When",
  "cache.requestDetails": "Request details",
  "cache.everyRequest": "Every request",
  "cache.onlyMisses": "Only when {cache} misses",
  "cache.writeBackHint": "A successful reply fills the cache automatically (cache-aside).",
  "cache.conditionDormant": "Upgrade the model to use this cache condition.",
  "cache.conditionNotCopied": "Cache condition removed: its lookup connection wasn't copied.",
  "cache.keepFor": "Keep for",
  "cache.noStore": "Don't store",
  "cache.notCached": "Not cached",
  "cache.items": "Items",
  "cache.popularity": "Popularity",
  "cache.even": "Even",
  "cache.gentle": "Gentle",
  "cache.typical": "Typical",
  "cache.steep": "Steep",
  "cache.popularityTop": "The top 1% of items get {percent}% of requests.",
  "cache.expected": "Expected: {hit} answered here (hit ratio) at {rate} · {fetch} reach {origin}",
  "cache.noTraffic": "No traffic reaches this rule",
  "cache.noCacheable": "No cacheable requests over the last 10 s",
  "cache.origin": "the origin",
  "cache.everythingElse": "Everything else",
  "cache.storeDefault": "Store other requests",
  "cache.custom": "Custom…",
  "cache.ttlMs": "Keep for (ms)",
  "cache.ttlHint": "100 ms to 1 day. Runs last at most 10 min; longer values still set the expected hit ratio.",
  "cache.hours": "{n} h",
  "cache.policy": "{ttl} · {count, plural, one {# item} other {# items}}",
  "cache.chip": "{hit}% hits{state, select, warming { · warming up} other {}}",
  "cache.semantics":
    "{hit}% of cacheable requests answered from the cache{state, select, warming {; warming up} other {}}",
  "cache.heading": "Cache",
  "cache.summary":
    "{mode, select, compact {{hit}% hits · {offload}% offload · recent ≤10s} other {Recent window (up to 10 s): {hit}% hits · origin offload {offload}%}}",
  "cache.originLine":
    "Recent window (up to 10 s): {node} sends {fetch} of {rate} requests/s here ({hit}% answered at the edge).",
  "cache.counts": "Answered here (hits): {hits} · Fetches: {misses} · Not cached: {notCached}",
  "cache.ruleMeasured":
    "{name}: {policy} → {hit} answered here since restart (hit ratio){expected, select, unavailable {} other { (expected {expected})}}",
  "cache.latency":
    "At this cache {scope, select, fault {since fault at {at} s} other {since restart}} · Hits p95 {hit} · Misses p95 {miss}",
  "cache.missTail": "{miss}% of cacheable requests miss",
  "cache.derivation":
    "{name}: {rate} requests/s, kept {ttl}, over {count, plural, one {# item} other {# items}} ({popularity}) → {hit}% hits. {fetch}/s reach {origin}.",
  "cache.coldDerivation": "If the cache were empty, {origin} would receive {rate} requests/s.",
  "cache.hitMetric": "cache hit ratio (%)",
  "cache.offloadMetric": "origin offload (%)",
  "cache.fetchMetric": "origin fetches",
  "cache.p95Metric": "latency p95 (ms)",
  "cache.runLesson":
    "Since restart: {node} answered {hit}% of cacheable requests; {origin} saw an average of {fetch} of {rate} requests/s.",
  "cache.hitTrace": "Hit at {node}",
  "cache.missTrace": "Miss at {node} · fetching from {origin}",
  "cache.passTrace": "Not cached: {reason}",
  "cache.hitFresh": "Hit at {node} · {rule} item #{item} · fresh for {ttl} more",
  "cache.noMatch": "no storing rule",
  "cache.method": "only GET and HEAD requests can be stored",
  "examples.caching": "Caching",
  "cache.model": "Cache rules answer fresh requests before fetching from the origin.",
  "cache.upgrade": "Enable caching…",
  "planning.deliveryUpgrade": "Use vendor delivery defaults…",
  "planning.deliveryUpgradeHint":
    "Each broker below starts following its vendor's default for messages its consumers keep failing. Values you set stay as they are.",
  "planning.deliveryUpgradeBroker": "{name}: {before} → {after}",
  // {name}: a function or an outside API that reads from a queue, topic or stream. Before the arrow: what happens now.
  "planning.deliveryUpgradeRefused":
    "{name}: messages it has no room for are lost → they wait in the queue or are delivered again",
  "planning.deliveryRoute":
    "{count, plural, one {# delivery} other {# deliveries}}, then its dead-letter route or dropped",
  "planning.deliveryBuiltIn":
    "{count, plural, one {# delivery} other {# deliveries}}, then its built-in dead-letter queue",
  "planning.deliveryRedriveUnlimited": "redelivered until it expires",
  "planning.deliveryWithDelay": "{policy}, {seconds} s before each redelivery",
  "planning.deliverySkip":
    "{count, plural, one {# attempt} other {# attempts}} in place, then its dead-letter topic or skipped",
  // A Lambda function that reads a log such as Kinesis or Kafka.
  "planning.deliveryRereads": "read again by Lambda until it expires, while the rest of its partition waits",
  "planning.deliveryEnable": "Use vendor defaults",
  "planning.deliveryEnabled": "Brokers now follow their vendor's delivery defaults",
  "cache.upgradeHint": "Enable cache rules on {nodes}. Requests answered there will no longer reach {origins}.",
  "cache.none": "none",
  "cache.upgradeSimulation": "{node} in “{simulation}”",
  "cache.exportLoss": "In the older file, every request reaches the origin; cache rules won't run.",
  "cache.noOrigin": "This node has nowhere to fetch from, so these rules don't change the run.",
  "cache.dormant": "Cache rules are kept in the file. Upgrade the model to start using them.",
  "threads.modelRequired": "Busy-thread scaling needs the Requests that wait model.",
  "autoscaling.busyHint":
    "Not built into Kubernetes: your service would publish it (for example through Prometheus). Here the simulator counts threads that are working or waiting on a call.",
  "autoscaling.perPod": "per pod",
  "admission.rejectedMetric": "rejected",
  "threads.simulationOverride": "In this simulation · diagram: {value}",
  "threads.exhaustedTimeout": "{cause} {name} gave up after {seconds, number} s (504).",
  // What a run measured, when it ends. {name}, {from}, {to}, {target}, {status} and {broker} are components.
  "runResult.callsTimedOut":
    "{timeouts, plural, one {# call} other {# calls}} from {from} to {to} timed out after {seconds, number} s. {name} ended with {free, number} of {slots, number} threads free; {status} completed {count, number} requests.",
  "runResult.poolLimit":
    "{name} makes up to {pool, number} calls to {target} at once; those that wait {mode, select, held {hold a thread} other {hold no thread}}. {status} completed {count, number} requests.",
  "runResult.scaled":
    "{name} {mode, select, free {held no thread while its calls waited} busy {scaled on busy threads} cpu {scaled on CPU} other {scaled by itself}} and reached {peak, plural, one {# replica} other {# replicas}}. {broker} ended with {count, number} waiting.",
  "threads.addedTimeoutSimulation": "Added a {ms, number} ms timeout to {from} → {to} in “{simulation}”",
  "threads.addedTimeoutDiagram": "Added a {ms, number} ms timeout to {from} → {to} in the diagram",
  "threads.lostCount": "{count, plural, one {# message lost} other {# messages lost}}",
  "threads.fixedSimulation": "{fix} in “{simulation}” · done",
  "threads.fixedDiagram": "{fix} in the diagram · done",
  "threads.lossOutcome":
    "{count, number} lost{timeouts, select, all {, all timed out after {seconds, number} s} some { · {timedOut, number} timed out} other {}}{deadLettered, plural, =0 {} other { · # dead-lettered · {dropped, number} dropped}}",
  "threads.outcome":
    "{outcome}{attempts, select, show { · {failed, plural, one {# failed attempt} other {# failed attempts}}} other {}}{late, plural, =0 {} one { · # late reply discarded} other { · # late replies discarded}}",
  "threads.pillHeldTitle": "{count, number} {from} threads held while waiting for {to}",
  "threads.pillFreeTitle":
    "{count, number} calls from {from} to {to} in flight, no thread held · {queued, number} queued for a connection",
  "threads.pillPoolHeld":
    "⌛ {count, number} calls · {queued, number} waiting for a connection{timedOut, plural, =0 {} other { · ✕ # timed out}}",
  "threads.pillPoolFree":
    "↗ {count, number} of {pool, number} connections · {queued, number} queued{timedOut, plural, =0 {} other { · ✕ # timed out}}",
  "threads.poolHeldDetail":
    "{working, number} working · {count, number} waiting on {name} · {queued, number} waiting for a connection (pool of {pool, number})",
  "threads.poolFreeDetail":
    "{working, number} working · {count, number} calls to {name} in flight · {queued, number} queued for a connection (pool of {pool, number}); no thread held",
  "threads.gatewayOutcome": "{count, number} failed: {name} gave up after {seconds, number} s (504 passed to caller)",
  "trouble.timedOut": "{name} gave up on {count, number} requests after {seconds, number} s (504)",
  "trouble.timeoutAnnounce": "{name} is timing out requests (504)",
  "trouble.down": "{name} is down",
  "trouble.downBroker": "Messages sent to it are dropped until it's back.",
  "trouble.downService": "Messages sent to it fail until it's back.",
  "trouble.dropping": "{name} is losing messages: {count} dropped",
  "trouble.lossAnnounce": "{name} is losing messages",
  "trouble.outageLoss": "Messages sent to it while it was down were dropped on arrival.",
  "trouble.noDlq": "They ran out of deliveries, and no dead-letter queue keeps them.",
  "trouble.noRetry": "Messages that fail here are dropped: nothing retries them.",
  "trouble.noReader": "Nobody reads {name}",
  "trouble.kept": "Messages wait in it until a consumer takes them: {count} so far, and rising.",
  "trouble.lag": "{name} is falling behind: lag {count} and rising",
  "trouble.lagAnnounce": "{name} is falling behind",
  "trouble.readers": "{names} {count, plural, =1 {doesn't} other {don't}} keep up with it.",
  "trouble.consumers": "Its consumers don't keep up with it.",
  "trouble.waiting": "Messages wait in {names} until it's back.",
  "trouble.waitingCount": "Messages wait in {names} until it's back ({count} so far).",
  "threads.waitHint": "Hold a thread until the reply arrives, or free it so other requests can use it.",
  "planning.more": "More",
  "threads.poolCeiling": "Connection pool limits calls to {rate} req/s.",
  // The callout, beside a suggested fix: this same run was replayed with the change, and {after} is what it measured,
  // {before} what the run without it did.
  "trouble.provenCalls":
    "Replaying this run with it: {after, plural, one {# request} other {# requests}} succeeded after the fault, not {before, number}.",
  "trouble.provenFetches":
    "Replaying this run with it: {after, plural, one {# fetch} other {# fetches}} for the item at once, not {before, number}.",
  "trouble.provenPeak":
    "Replaying this run with it: at most {after, plural, one {# message} other {# messages}} waited, not {before, number}.",
  "trouble.provenWaiting":
    "Replaying this run with it: {after, plural, one {# message} other {# messages}} waiting at the end, not {before, number}.",
  "trouble.noneProven":
    "No fix is proven: {count, plural, one {# change was} other {# changes were}} replayed, and none solved this.",
  // What the suggested fix costs.
  "trouble.givesUp":
    "{fix, select, jitter {Failed calls wait longer before they retry.} budget {Some failed calls are not retried.} breaker {While the breaker is open, calls fail at once.} shedding {Requests beyond the queue limit are refused.} attempts {Calls that fail twice fail for good.} coalesce {Readers of the item wait for its one fetch.} timeout {Calls that take longer fail.} thread {The caller has to handle replies as they arrive.} min {More replicas run all the time, also when idle.} other {More replicas run while it is busy.}}",
  "trouble.restore": "Restore",
  "trouble.addConsumer": "Add a consumer",
  "trouble.addDlq": "Add dead-letter queue",
  "trouble.events": "Show events",
  "trouble.inputs": "Inputs…",
  "trouble.dismiss": "Dismiss",
  "autoscaling.cpuName": "CPU",
  "autoscaling.hpaName": "Kubernetes HPA",
  "autoscaling.range": "Replica range · Initial: {initial, number} · Minimum: {min, number} · Maximum: {max, number}",
  "autoscaling.cloudPreset":
    "{platform} · {variant, select, cpu {CPU target} alb {ALB requests} step {Step scaling} http {HTTP requests} event {Event rule} rules {Scale rules} other {Concurrency}}",
  "autoscaling.cloudReason":
    "{reason, select, alarm {Waiting for the alarm: {periods, number} of {needed, number} periods} step {Step adjustment} rule {Scale rule} flapping {Deferred: scaling in would trigger a scale-out} request {Requests are waiting: adding capacity on demand} default {A metric can't be read: default capacity} cooldown {Waiting for the cooldown} target {Target} tolerance {Within tolerance} missing {No data: keeping capacity} max {Maximum reached} other {Unknown}}",
  "autoscaling.cloudMetric":
    "{kind, select, cpuRequest {{value}% of the CPU request (target {target}%)} memoryRequest {{value}% of the memory request (target {target}%)} cpuMilli {{value}m CPU per replica (target {target}m)} memoryMiB {{value} MiB memory per replica (target {target} MiB)} backlog {{value} waiting messages (target {target} per worker)} cpu {{value}% of allocated CPU (target {target}%)} memory {{value}% of allocated memory (target {target}%)} busyThreads {{value}% of threads per pod (target {target}%)} busyThreadsPerPod {{value} busy threads per pod (target {target})} concurrency {{value}% of maximum concurrency (target {target}%)} httpRate {{value} HTTP requests/s (target {target} per replica)} albRequestCountPerTarget {{value} requests per task per minute (target {target})} albRequestCount {{value} load balancer requests per minute (threshold {target})} httpQueue {{value} queued requests per instance (threshold {target})} other {{value} (target {target})}}",
  "autoscaling.minCount":
    "{unit, select, tasks {Minimum tasks} instances {Minimum instances} other {Minimum replicas}}",
  "autoscaling.maxCount":
    "{unit, select, tasks {Maximum tasks} instances {Maximum instances} other {Maximum replicas}}",
  "autoscaling.initialCount":
    "{unit, select, tasks {Initially running tasks} instances {Initially running instances} other {Initially ready replicas}}",
  "autoscaling.taskCpuTarget": "CPU target (% of task CPU)",
  "autoscaling.albTarget": "Requests per task per minute (ALB)",
  "autoscaling.loadBalancer": "Load balancer",
  "autoscaling.httpTarget": "HTTP requests per second, per replica",
  "autoscaling.concurrency": "Concurrency (requests per instance)",
  "autoscaling.concurrencyTarget": "Concurrency target (% of maximum)",
  "autoscaling.instanceCpuTarget": "CPU target (% of instance CPU)",
  "autoscaling.ruleThreshold":
    "{rule, select, outCpu {Scale out above CPU (% of instance)} outMemory {Scale out above memory (% of instance)} outQueue {Scale out above queued HTTP requests per instance} inCpu {Scale in below CPU (% of instance)} inMemory {Scale in below memory (% of instance)} inQueue {Scale in below queued HTTP requests per instance} other {Rule threshold}}",
  "autoscaling.stepCpuAbove": "Scale out above CPU (% of task CPU)",
  "autoscaling.metricPeriod": "Metric period (ms)",
  "autoscaling.alarmOut": "Alarm periods to scale out (assumption)",
  "autoscaling.alarmIn": "Alarm periods to scale in (assumption)",
  "autoscaling.scaleOutCooldown": "Scale-out cooldown (ms)",
  "autoscaling.scaleInCooldown": "Scale-in cooldown (ms)",
  "autoscaling.scaleCooldown": "Cooldown after scaling (ms)",
  "autoscaling.evaluation": "Evaluation interval (ms, assumption)",
  "autoscaling.ruleWindow": "Rule window (ms)",
  "autoscaling.scaleInDelay": "Idle instance retention (ms, assumption)",
  "autoscaling.cloudPolicy": "Policy (JSON)",
  "autoscaling.approximate":
    "An approximation of {platform} scaling. Workload costs and settings marked “assumption” are estimates, not {platform} guarantees.",
  "autoscaling.cpuAllocated": "CPU: {value}% of allocated",
  "autoscaling.alarmPeriods": "Alarm: {periods, number} of {needed, number} periods",
  "autoscaling.planTitle": "{name}: scenario sizing",
  "autoscaling.planMax":
    "{scaled, select, true {At {traffic}× traffic in “{simulation}”} other {In “{simulation}”}}, {platform} hits its maximum of {from, number}{metric}.{startup} {verified, select, true {Raise the maximum to {to, number}. A rerun with this change confirmed it.} other {Raising it to {to, number} didn't help in a rerun, so no fix is offered.}}",
  "autoscaling.planPartitions":
    "{scaled, select, true {At {traffic}× traffic in “{simulation}”} other {In “{simulation}”}}, {platform} wants {wanted, number} {unit, select, tasks {tasks} instances {instances} other {replicas}}, but only {from, number} partitions of {broker} can be read. {verified, select, true {Raise the partitions to {to, number}. A rerun with this change confirmed it.} other {Raising them to {to, number} didn't help in a rerun, so no fix is offered.}}",
  "autoscaling.planQuota":
    "{scaled, select, true {At {traffic}× traffic in “{simulation}”} other {In “{simulation}”}}, {platform} hits its maximum of {from, number}, but an admission quota still refuses {rejected, number} requests with a higher maximum. More capacity can't add allocation.",
  "autoscaling.planMin":
    "{scaled, select, true {At {traffic}× traffic in “{simulation}”} other {In “{simulation}”}}, up to {backlog, number} messages waited while {platform} started {unit, select, tasks {tasks} instances {instances} other {replicas}}. Set the minimum to {to, number} (from {from, number}). A rerun with this change confirmed it.",
  "autoscaling.planAt": " at {metric}",
  "autoscaling.planTarget":
    "{scaled, select, true {At {traffic}× traffic in “{simulation}”} other {In “{simulation}”}}, the backlog grew while {platform} stayed below its target{metric}. Lower the target to {to, number} so it scales out sooner. A rerun with this change confirmed it.",
  "autoscaling.planFixTarget": "Lower target to {to, number}",
  "autoscaling.planStartup":
    " Up to {count, number} messages waited while {unit, select, tasks {tasks} instances {instances} other {replicas}} started.",
  "autoscaling.planUnavailable":
    "Scenario sizing is unavailable for this diagram: “{simulation}” needs more simulated work than the planning budget allows. Playback still shows what happens.",
  "autoscaling.planWhy":
    "Played with the same engine and seed as playback. A suggestion is a fix only when a rerun with it bears it out.",
  "autoscaling.planFixMax": "Raise maximum to {to, number}",
  "autoscaling.planFixMin": "Set minimum to {to, number}",
  "autoscaling.planFixPartitions": "Set {name} partitions to {to, number}",
  "autoscaling.taskMemoryTarget": "Memory target (% of task memory)",
  "autoscaling.scaleOutThreshold": "Scale-out threshold",
  "autoscaling.lbRequired":
    "Connect a load balancer with a request flow to this service, then choose it below. This preset isn't saved until you do.",
  "autoscaling.busRequired":
    "Connect a Service Bus queue to this app, then choose it below. This preset isn't saved until you do.",
  "autoscaling.docs": "{platform} scaling documentation",
  "autoscaling.checkMaxPlatform":
    "{platform} needs {needed, number} at its target; maximum {max, number}. Startup and partition limits still apply.",
  "staticAuth.title": "Signing in · Live Diagrams",
  "staticAuth.finishing": "Finishing sign-in…",
  "staticAuth.nothing": "Nothing to do here. You can close this window.",
  "staticAuth.failed": "Sign-in didn't finish. You can close this window.",
  "staticAuth.signedIn": "Signed in. You can close this window.",
  "staticSkill.title": "Use Live Diagrams with your AI agent",
  "staticSkill.description":
    "Install the Live Diagrams Agent Skill in Claude Code, Codex or the Claude apps: your agent draws architecture diagrams and returns a private interactive HTML file, a diagram file or a livediagrams.dev link.",
  "staticSkill.intro":
    'The {skill} Agent Skill lets your coding agent draw diagrams for you. Ask "diagram our order pipeline" and it writes a {file} file, checks it, and asks what you want back. Nothing is uploaded. It needs Node.js 20 or later, and no account or API key.',
  "staticSkill.htmlLabel": "Interactive HTML file",
  "staticSkill.html":
    "{label}, recommended for work and company diagrams: one file that plays the simulations, works offline and makes no network requests. Only people who have the file can open it, and with a password only people who also have the password. You type the password in your own terminal, never in the chat.",
  "staticSkill.diagramLabel": "Diagram file",
  "staticSkill.diagram": "{label} ({file}), to keep editing at livediagrams.dev.",
  "staticSkill.imageLabel": "Image",
  "staticSkill.image": "{label}: it tells you how to export one from the app.",
  "staticSkill.linkLabel": "Share link",
  "staticSkill.link": "{label}: anyone who has the link can open the diagram, so private diagrams never get one.",
  "staticSkill.claudeCommands":
    "Coming soon: this skill will also be in Claude's plugin directory once approved. Run these two commands in Claude Code:",
  "staticSkill.claudeApps": "Claude apps (claude.ai, desktop)",
  "staticSkill.settings": "Settings > Capabilities > Skills",
  "staticSkill.upload": "Download {zip}, then upload it in {settings}.",
  "staticSkill.unzip": "Unzip the skill into {personal} (for you) or {repo} (for one repository).",
  "staticSkill.otherAgents": "Other agents",
  "staticSkill.other":
    "Agents that read the Agent Skills format: copy the {folder} folder from the zip into the agent's skills folder. The skill itself is {skill}.",
  "staticSkill.thenAsk": "Then ask",
  "staticSkill.request":
    '"Diagram a Kafka order pipeline: an order service publishes orders.created, billing and inventory consume it, and failed messages go to a dead-letter queue." For a work diagram, ask for the HTML file and a "Confidential" banner.',
  "staticSkill.browserTitle": "In the browser",
  "staticSkill.browser":
    "If your browser's AI assistant supports WebMCP, it can change the diagram open at livediagrams.dev directly. Type your request in the assistant, not in the page; each change appears in the page's AI panel with Undo.",
  "staticSkill.back": "← Back to Live Diagrams",
  "staticSkill.copy": "Copy",
  "staticSkill.copied": "Copied",
  "staticSkill.selectCopy": "Select and copy",
  "collab.startTitle": "Edit together",
  "collab.startLead": "People with the link knock, and you or a co-host let them in to see and edit this diagram.",
  "collab.ipServer":
    "This site's collaboration server ({host}) sees your IP address and when you're in a room, never the diagram or the link.",
  "collab.joinIpServer":
    "This site's collaboration server ({host}) will see your IP address and when you're in a room, never the diagram or the link.",
  "collab.serverUnreachable": "Could not reach the collaboration server. Try again or ask whoever runs this copy.",
  "collab.roomFull": "This room is full.",
  "collab.serverFull": "The collaboration server is at capacity. Try again later.",
  "collab.ipPeers": "Everyone in the room can see your IP address.",
  "collab.ipTrackers":
    "The services below, which introduce you to the others, see your IP address too, but never the diagram or the link.",
  "collab.encrypted": "The diagram is end-to-end encrypted. Your copy stays on this device when you leave.",
  "collab.yourName": "Your name in the room",
  "collab.services": "Services: {list}",
  "collab.noServers": "This copy of {app} has no collaboration servers set up.",
  "workspaceRoom.noDocumentCopy": "Ask the room's host to send a diagram file. No diagram has arrived on this page.",
  "workspaceValidation.range": "{field}: enter a number from 0 to {max, number}.",
  "workspaceValidation.integerRange": "{field}: enter a whole number from 0 to {max, number}.",
  "workspaceValidation.target": "{field}: choose an existing target in this diagram.",
  "workspaceValidation.number": "{field}: enter a finite number.",
  "workspaceValidation.title": "Title: enter a name for this simulation.",
  "workspaceValidation.id": "Id: enter an id for this simulation.",
  "collab.noServersHint":
    "If you run it, name them with VITE_COLLAB_TRACKERS when you build it (see the self-hosting guide).",
  "collab.chipNoServers": "No collaboration servers",
  "collab.watchOffer": "{alias} is showing Live: {title}",
  "collab.watch": "Watch",
  "collab.watchMenu": "Watch {alias}'s Live",
  "collab.watchStop": "Watch on my own",
  "collab.followView": "Follow {alias}'s view",
  "collab.chipFollowing": "Following {alias}",
  "collab.chipJoining": "Joining {alias}'s Live…",
  "collab.chipCatchingUp": "Catching up… {at} of {of}",
  "collab.chipHostDropped": "{alias}'s connection dropped. Waiting…",
  "collab.watchingOwn": "You're watching on your own now.",
  "collab.cantFollow": "This browser can't follow exactly, so you're watching on your own.",
  "collab.versionDiffers": "{alias} is on a different version of Live Diagrams. Reload both pages to watch together.",
  "collab.askToDrive": "Ask to drive",
  "collab.askedToDrive": "Asked to drive…",
  "collab.showToRoom": "Show my Live to the room…",
  "collab.askedToShow": "Asked to show your Live…",
  "collab.promptDrive": "{alias} asks to drive Live",
  "collab.promptShow": "{alias} wants to show “{title}”",
  "collab.letThem": "Let them",
  "collab.showEveryone": "Show everyone",
  "collab.notNow": "Not now",
  "collab.declined": "Not now: {alias} said no, or didn't answer in time.",
  "collab.nowDriving": "You're driving Live. Everyone watching follows you.",
  "collab.nowHost": "You're the host of this room now.",
  "collab.liveRebased": "Live started over at the same moment, so the room can watch the same run.",
  "collab.isDriving": "{alias} is driving.",
  "collab.makeCohost": "Make co-host",
  "collab.removeCohost": "Not a co-host",
  "collab.letDrive": "Let them drive",
  "collab.takeBack": "Take back Live",
  "collab.makeHost": "Make host",
  "collab.roleHost": "host",
  "collab.roleCohost": "co-host",
  "collab.roleDriving": "driving",
  "collab.roleViewing": "can view",
  "collab.letEdit": "Can edit",
  "collab.newViewOnly": "New people can view only",
  "collab.youViewOnly": "You can view this room. The host or a co-host can let you edit.",
  "collab.nowEditing": "You can edit this room now.",
  "collab.knockingTitle": "Asking to join…",
  "collab.knockingHint": "The host or a co-host will let you in. You'll see the diagram then.",
  "collab.knockPrompt": "{alias} wants to join",
  "collab.admit": "Admit",
  "collab.deny": "Deny",
  "collab.admitNamed": "Admit {alias}",
  "collab.denyNamed": "Deny {alias}",
  "collab.removalLimit": "This room has reached its removal limit. Start a new room to remove anyone else.",
  "collab.removeFailed": "{alias} wasn't removed: the room changed meanwhile. They're still in the room; try again.",
  "collab.removePerson": "Remove from room",
  "collab.askBeforeJoin": "Ask before people join",
  "collab.deniedNotice": "The host didn't let you in to this room.",
  "collab.removedNotice": "You were removed from the room. Your copy stays in Your diagrams.",
  "collab.waitVerifying": "Connected. Checking who's here…",
  "collab.waitDocument": "Connected. Waiting for the diagram…",
  "collab.unsupportedBrowser":
    "This browser can't join this room: it can't check the room's signatures. Update it, or open the link in another browser.",
  "collab.unsupportedStart":
    "This browser can't start a room: it can't make the keys that let you choose who joins. Update it, or use another browser.",
  "collab.refusedViewOnly":
    "Your change was undone: you can view this room, not edit it. Ask the host to let you edit.",
  "collab.watchTooLarge": "This run is too large to share with the room. The next one is shared.",
  "collab.followTooLarge": "This run is too large to follow, so you're watching on your own.",
  "collab.watchEnded": "{alias} stopped showing Live. You're watching on your own.",
  "collab.announceCatchingUp": "Catching up with {alias}'s Live…",
  "collab.startRoom": "Start room",
  "collab.starting": "Starting…",
  "collab.roomOpenWaiting": "Room open · waiting for someone to join",
  "collab.roomLink": "Room link",
  "collab.copy": "Copy",
  "collab.copied": "Copied",
  "collab.copyBlocked": "The browser blocked copying. Select the link and copy it.",
  "collab.sendLink": "Send this link the way you'd send a password.",
  "collab.privateOff": "Links, rooms and public embeds are off for a private diagram.",
  "collab.joinTitle": "Join a room?",
  "collab.joinLead": "Someone invited you to edit a diagram together.",
  "collab.joinIpPeers": "Everyone in the room will see your IP address.",
  "collab.unverified": "Names aren't verified: anyone can type any name.",
  "collab.dontJoin": "Don't join",
  "collab.join": "Join",
  "collab.linkProblemTitle": "This room link can't be opened",
  "collab.linkDamaged":
    "This room link is damaged or incomplete. Ask for the link again, and make sure it was copied in full.",
  "collab.linkNewer":
    "This room link was made by a newer version of Live Diagrams. Reload the page to get the latest version.",
  "collab.linkAmbiguous": "This link mixes a room with another kind of link, so it can't be opened safely.",
  "collab.linkInQuery":
    "This room link puts its key where servers can see it. Ask whoever sent it to start a new room and send a fresh link.",
  "collab.chipWaiting": "Room open · waiting for others",
  "collab.chipHere": "{count, plural, one {# here} other {# here}}",
  "collab.chipConnecting": "Connecting to the room…",
  "collab.chipFailed": "Could not connect",
  "collab.chipElsewhere": "In a room: {title}",
  "collab.show": "Show",
  "collab.copyRoomLink": "Copy room link",
  "collab.roomLinkCopied": "Room link copied",
  "collab.chipReconnecting": "Reconnecting…",
  "collab.joined": "{alias} joined.",
  "collab.left": "{alias} left.",
  "collab.chipAlone": "Everyone else left · your copy is safe",
  "collab.chipLabel": "Room: {status}",
  "collab.roomMenu": "This room",
  "collab.inRoom": "In this room",
  "collab.you": "You — {alias}",
  "collab.peer": "{alias} (unverified) · {status, select, active {active} idle {idle} other {away}}",
  "collab.iceFailed": "Your network or theirs blocks direct connections.",
  "collab.noAnswer": "No one else is in this room right now. They may have left, or their network may be blocking it.",
  "collab.palette": "Edit together…",
  "collab.paletteKeywords": "collaborate room edit together live peers invite",
  "collab.leave": "Leave room",
  "collab.connectingTitle": "Connecting to the room…",
  "collab.connectingHint": "Waiting for someone in the room to send the diagram. Your own diagrams aren't changed.",
  "collab.leftNotice": "You left the room. Your copy is in Your diagrams.",
  "collab.leftPrivateNotice": "You left the room because this diagram is now private. Your copy stays on this device.",
  "collab.openFailed": "Could not open the room. Try the link again.",
  "collab.unsavedTitle": "Your copy couldn't be saved",
  "collab.unsavedBody":
    "You left the room, but this browser couldn't keep your copy of the diagram (its storage is full or blocked). Save a file copy, try again, or discard the changes.",
  "collab.unsavedAgain": "Still couldn't save it. Save a file copy to keep it.",
  "collab.discardChanges": "Discard changes",
  "collab.storageFull":
    "This browser's storage is full, so the room's diagram can't be kept here. Free some space and try again.",
  "collab.presetTitle": "Collaboration: editor and recovery",
  "collab.presetDescription":
    "The real editor with scoped Undo and encrypted recovery on this device. Lab only; no public network.",
  "collab.savedDevice": "Saved on this device",
  "collab.saveCopy": "Save a file copy",
  "collab.copyRecoveryLink": "Copy Lab recovery link",
  "collab.linkCopied": "Recovery link copied",
  "collab.copyFailed": "Could not copy. Select and copy this recovery link:",
  "collab.invalidDocument": "The room needs recovery. Save its shared data before starting a new room.",
  "collab.saveRoomData": "Save room data",
  "collab.targetRemoved": "The element you were editing was removed by a peer.",
  "collab.controlRemoved": "A peer changed the properties you were editing. Focus returned to the canvas.",
  "collab.refusedKey": "Your last change was undone: a field name is too long for a room. Shorten it and try again.",
  "collab.refusedText": "Your last change was undone: its text is too long for a room. Shorten it or save a file copy.",
  "collab.refusedDepth":
    "Your last change was undone: a value is nested too deeply for a room. Simplify it or save a file copy.",
  "collab.refusedSize":
    "Your last change was undone: it is too large for one room edit. Split it into smaller edits or save a file copy.",
  "collab.refusedId":
    "Your last change was undone: an element ID cannot be used in a room. Paste a fresh copy and try again.",
  "collab.refusedFull":
    "Your last change was undone: the room is full. Save a file copy to keep editing outside the room.",
  "collab.leftPrivate":
    "Sharing stopped because this diagram is Private. Your changes stay on this device. Save a file copy to keep them.",
  "collab.privateDraft": "Sharing stopped · save a file copy to keep your Private changes",
  "collab.synced": "Connected and synced",
  "collab.connecting": "Connecting…",
  "collab.offline": "Offline · changes are in memory",
  "collab.loadFailed": "Could not open the Lab room. Reload to try again.",
  "collab.damagedRecovery":
    "A damaged local copy was found. Some changes may be missing. Rejoin a peer or save a file copy.",
  "collab.labOnly":
    "Lab only: an invented room over a local test transport. Keep the recovery link to reopen your local copy or connect another tab. Local copies expire after 30 days; the oldest are evicted past 16 rooms or 64 MiB. Room keys are never stored by the app.",
  "fault.droppedCount": "{count, plural, one {# message dropped} other {# messages dropped}}",
  "fault.restoreBoundaryFirst": "Restore {boundary} first.",
  "fault.marker": "{action}: {target}",
  "fault.clearAction": "Clear fault",
  "fault.slowerBadge": "{factor}× slower",
  "fault.failureBadge": "fails {rate}%",
  "fault.cause": "{label}: {fault}. Clear the fault to restore normal behaviour.",
  "fault.hover": "Fault: {fault} (Clear in Fault ▸).",
  "fault.boundaryDown": "{label} is down",
  "fault.routedElsewhere": "No messages dropped here. New requests can go elsewhere.",
  "fault.restoreNamed": "Restore {label}",
  "fault.unavailablePreset": "{name}: {reason}",
  "fault.needsBoundary": "needs a boundary",
  "fault.needsLink": "needs a link between two boundaries",
  "fault.needsNode": "needs a node",
  "runResult.loss": "Lost {count, plural, one {# message} other {# messages}} at {label}",
  "runResult.noLoss": "No messages lost",
  "runResult.degraded": "Every request was answered, {count, number} from a fallback",
  "runResult.noLossFailed": "No messages lost; other expectations failed",
  "runResult.noLossPending": "No messages lost; some expectations were not evaluated",
  "fault.unnamedTarget": "the system",
  "latency.samplingSinceFault":
    "from {count, plural, one {# sampled message} other {# sampled messages}} · since the last fault change",
  "latency.faultScope":
    "From {count, plural, one {# finished message} other {# finished messages}} since {change}. Animation time not counted.",
  "latency.windowDown": "{label} went down",
  "latency.windowRestored": "{label} was restored",
  "latency.windowCut": "{label} was cut",
  "latency.windowSlow": "{label} became {factor}× slower",
  "latency.windowFail": "{label} began failing {rate}%",
  "latency.windowDeploy": "a new version of {label} started going out",
  "latency.windowRolledBack": "{label} was rolled back",
  "latency.seconds": "{value} s",
  "latency.compactBreakdown": "Waiting {wait} · work {work}",
  "latency.finishedScope":
    "From {count, plural, one {# finished message} other {# finished messages}} since restart. Animation time not counted.",
  "latency.p50Metric": "latency p50 (ms)",
  "latency.budgetTitle": "Latency budgets",
  // Menu and button: opens the dialog that sets a limit for a component's latency.
  "latency.budget": "Latency budget…",
  "latency.budgetWithin": "{node} {metric} {measured} ms, budget {budget} ms · within budget",
  "latency.budgetOver": "{node} {metric} {measured} ms, budget {budget} ms · over budget",
  "latency.budgetHop": "Most of it is added at {hop}: about {added} of {mean} ms on average.",

  // At the end of a simulation: what happened in it, one line per moment, in order of time. Each line starts with its
  // time and is a button that goes to that moment. They say what came after what, never that one thing caused another.
  "runStory.title": "What happened, in order",
  "runStory.more": "and {count, plural, one {# later moment} other {# later moments}}",
  "runStory.failed": "What happened in this run, step by step, couldn't be worked out.",
  "runStory.down": "{name} goes down",
  "runStory.up": "{name} is up again",
  "runStory.paused": "{name} is paused",
  "runStory.downAtStart": "{name} is down from the start",
  // {name} is a boundary: a box around components, such as "Zone A". One of them can still be down for its own reasons.
  "runStory.boundaryUp": "The outage of {name} ends",
  "runStory.slow": "{name} slows down: its work takes {factor} times as long",
  "runStory.slowAgain": "{name} now takes {factor} times as long as normal",
  "runStory.slowEnds": "{name} is back to its normal speed",
  "runStory.fail": "{name} starts failing {percent}% of its work",
  "runStory.failEnds": "The extra failures at {name} end",
  // {from} and {to} are components.
  "runStory.cut": "The connection from {from} to {to} is cut",
  "runStory.reconnected": "The connection from {from} to {to} is back",
  "runStory.purge": "The cache of {name} is purged",
  // Only what one of its caching rules keeps.
  "runStory.purgePart": "Part of the cache of {name} is purged",
  "runStory.release": "A new version of {name} starts going out",
  // Somebody added {name} to the diagram while the simulation ran, and it took part from then on.
  "runStory.join": "{name} joins the run",
  "runStory.threads": "All threads of {name} are waiting for calls they made",
  // More and more messages or requests wait at {name}, which can be a queue, a topic or a service.
  "runStory.queue": "Work starts piling up at {name}",
  // Of the calls from {from} to {to}, at least as many are second or later tries as first tries.
  "runStory.retries": "Retries at least double the calls from {from} to {to}",

  // Under a latency budget at the end of a run: real calls of that run are followed to see where their time went.
  "latencyBudget.following": "Following the calls near {metric}…",
  // Instead of the breakdown, when the run was too long to be played again in the background.
  "latencyBudget.notFollowed": "Single calls couldn't be followed in this run.",
  // {metric} is p50 or p95. {range} is how long these calls took, such as "812–905" or "812".
  "latencyBudget.calls": "From {count, plural, one {# call} other {# calls}} near {metric}, which took {range} ms.",
  "latencyBudget.messages":
    "From {count, plural, one {# message} other {# messages}} near {metric}, which took {range} ms.",
  // {part} is one of the lines below, such as "Waiting for a turn at Orders".
  "latencyBudget.most": "Most of the time: {part} ({ms} of {total} ms).",
  "latencyBudget.largest": "The largest part: {part} ({ms} of {total} ms).",
  "latencyBudget.where": "Where the time went",
  "latencyBudget.partMs": "{ms} ms",
  "latencyBudget.total": "All of it, on average",
  "latencyBudget.together": "Of calls made at the same time, only the one that answered last counts.",
  // Parts of a call's time. {node}, {from} and {to} are components' names; the call goes from {from} to {to}.
  "latencyBudget.partQueue": "Waiting for a turn at {node}",
  "latencyBudget.partWork": "{node} handling it",
  "latencyBudget.partConnection": "{from} waiting for a free connection to {to}",
  "latencyBudget.partThere": "On the way from {from} to {to}",
  "latencyBudget.partBack": "Reply on its way from {to} to {from}",
  "latencyBudget.partUnanswered": "No answer to {from} from {to}: the link is cut",
  "latencyBudget.partTries": "Failed tries from {from} to {to}, with the pauses between",
  "latencyBudget.partAttempts": "Failed attempts at {node}, with the waits between",
  "latencyBudget.partFallback": "{from} using its fallback for {to}",
  "latencyBudget.partBroker": "Waiting in {node}",
  "latencyBudget.partSmall": "{count, plural, one {# smaller part} other {# smaller parts}}",
  // Time that nothing in the design causes.
  "latencyBudget.partStep": "Not from your design: the simulation moves in steps of 10 ms",
  "latencyBudget.partPaused": "Not from your design: {node} was paused",
  "latencyBudget.partUnknown": "Not known what this time went to",

  // The dialog that sets a latency budget: "p95 must stay under … ms", saved as an expectation of a simulation.
  "latencyBudget.title": "Latency budget for {node}",
  // The dialog was opened from a connection. {node} is the component the connection leads to.
  "latencyBudget.connection": "Measured at {node}, where this connection leads",
  "latencyBudget.percentile": "What must stay under it",
  "latencyBudget.p95": "p95: 95 of 100 are faster",
  "latencyBudget.p50": "p50: half are faster",
  "latencyBudget.limit": "Limit (ms)",
  // {metric} is p50 or p95.
  "latencyBudget.measured": "Measured now: {metric} {ms} ms. The suggestion leaves some room above it.",
  "latencyBudget.unmeasured": "Nothing is measured here yet. Live shows how long it takes.",
  // {label} is the expectation's own name.
  "latencyBudget.exists": "This simulation has this budget already: “{label}”. Saving changes its limit.",
  "latencyBudget.checkedIn": "Checked when this simulation ends",
  "latencyBudget.newSimulation": "A new one, with the diagram's own traffic",
  "latencyBudget.makesOne": "Saving also makes the simulation: 30 s of the diagram's own traffic.",
  "latencyBudget.noTraffic": "Nothing sends traffic, so there would be nothing to measure. Give a sender a rate first.",
  "latencyBudget.save": "Save budget",
  // Someone else in the room deleted the chosen simulation while the dialog was open. {name} is its title.
  "latencyBudget.gone": "“{name}” was deleted meanwhile, so nothing was saved. Check which simulation to use now.",
  // {name} is the simulation's title.
  "latencyBudget.saved": "Budget saved in “{name}” (undo with Ctrl+Z).",
  // The new simulation's title, saved in the diagram.
  "latencyBudget.simulation": "Latency budget",
  // The expectation's name, saved in the diagram, such as "Orders stays within its p95 budget".
  "latencyBudget.label": "{node} stays within its {metric} budget",

  // Nothing sends messages into the diagram, so nothing moves. The first is a status in Live; the buttons below, and the
  // sentences after it, follow it. {name} is a component's own name, {boundary} the box around it on the canvas.
  "trafficOffer.none": "Nothing is sending traffic yet.",
  "trafficOffer.into": "Send traffic into {name}",
  "trafficOffer.intoWithin": "Send traffic into {name}, in {boundary}",
  // The component is a sender (people, an app) whose rate is zero.
  "trafficOffer.from": "Send traffic from {name}",
  "trafficOffer.fromWithin": "Send traffic from {name}, in {boundary}",
  // After the buttons, in small type.
  "trafficOffer.hint": "At an example rate.",
  // In a presentation, where nothing can be added. "Inject" is the item in the component's menu (simMenu).
  "trafficOffer.presenting":
    "Nothing is sending traffic yet. Right-click a component (or press Shift+F10) and choose Inject to send a request.",
  // After "Nothing is sending traffic yet.", before the buttons.
  "trafficOffer.orSimulation": "Pick a simulation, or send example traffic:",
  // After "Nothing is sending traffic yet.", on a diagram with only notes, or with nothing a message could go to.
  "trafficOffer.addFirst": "Add a component that takes messages first.",
  // The second line on the new sender's card, saved in the diagram: its rate is made up.
  "trafficOffer.example": "Example rate",
  // {rate} is a made-up number of messages.
  "trafficOffer.addedInto":
    "Added example traffic into {name}: {rate, plural, one {# message} other {# messages}} a second. Change the rate in its properties.",
  "trafficOffer.sendsFrom":
    "{name} sends example traffic: {rate, plural, one {# message} other {# messages}} a second. Change the rate in its properties.",
  "liveMenu.faultHint":
    "Right-click any node to inject messages, add a fault or trace one. Click a moving message to trace it.",
  "fault.menu": "Fault",
  "fault.takeDown": "Take down",
  "fault.restore": "Restore",
  "fault.slow": "Slow down",
  "fault.fail": "Fail",
  "fault.factor": "{factor}×",
  "fault.rate": "{rate}%",
  "fault.cut": "Cut link",
  "fault.reconnect": "Restore link",
  "fault.clear": "Clear slowdown and failures",
  "fault.action": "Fault",
  "fault.kind": "Fault kind",
  "fault.target": "Target",
  "fault.normal": "Normal",
  "fault.noFailures": "No injected failures",
  "fault.zoneOutage": "Zone outage",
  "fault.regionConnectivity": "Region connectivity",
  "fault.dependencyOutage": "Dependency outage",
  "fault.needsDependency": "needs a data store or outside dependency",
  "fault.node": "Node outage",
  "fault.reportTitle": "Drill report",
  "fault.reportWindow": "{fault} at {at} s, for {duration} s",
  "fault.reportHeld": "{fault} at {at} s, never restored",
  // A deployment that lasted to the end of the run. {fault} names it, like "Deployment: Checkout", {at} is when it began.
  // {state} is never shown: "stayed" when the new version is fully out, "undoing" when it was being rolled back, "out"
  // when it was still going out.
  "fault.reportDeployHeld":
    "{state, select, stayed {{fault} at {at} s, never rolled back} undoing {{fault} at {at} s, still rolling back} other {{fault} at {at} s, still going out}}",
  // The headline of a finished run in which a new version of a component went out. {name} is the component where the
  // requests failed, {seconds} a number like "8" or "5.4", counted from the start of the deployment.
  "fault.deployUndone":
    "{count, plural, one {Rolled back after {seconds} s: # request failed at {name}} other {Rolled back after {seconds} s: # requests failed at {name}}}",
  // Nobody rolled the bad version back.
  "fault.deployStayed":
    "{count, plural, one {The new version stayed: # request failed at {name}} other {The new version stayed: # requests failed at {name}}}",
  // A good version is fully out; the requests failed while nothing was running.
  "fault.deployOut":
    "{count, plural, one {New version out after {seconds} s: # request failed at {name}} other {New version out after {seconds} s: # requests failed at {name}}}",
  "fault.deployUnfinished":
    "{count, plural, one {The new version was still going out: # request failed at {name}} other {The new version was still going out: # requests failed at {name}}}",
  "fault.deployUndoing":
    "{count, plural, one {The new version was still being rolled back: # request failed at {name}} other {The new version was still being rolled back: # requests failed at {name}}}",
  // The simulation counts every attempt here, also of a message that was tried again and arrived.
  "fault.reportLost": "{count, plural, =0 {No messages lost} one {# attempt failed} other {# attempts failed}}",
  "fault.reportCallers": "Callers hit: {names}",
  "fault.reportNoCallers": "No callers hit",
  "fault.reportFallback": "Answered from a fallback: {names}",
  "fault.reportFallbackCaller": "{name}, {count, plural, one {# request} other {# requests}}",
  "fault.reportLatency": "Slowest source p95: {before} ms before, {during} ms during",
  "fault.reportRecovered": "Attempts stopped failing {seconds} s after the restore",
  "fault.reportRecoveredAtRestore": "Attempts stopped failing at the restore",
  "fault.reportStillLosing": "Attempts were still failing when the run ended",
  "fault.reportNotRestored": "Not restored before the run ended",
  "fault.reportWithoutHand":
    "What you broke or restored by hand isn't in the report: this run is too big to play again.",
  "fault.reportMore": "and {count, plural, one {# more fault window} other {# more fault windows}}",
  "fault.slowDependency": "Slow dependency",
  "fault.errorSpike": "Error spike",
  // A new version of a component's code going out ("deployment"), as something a simulation tries.
  "fault.deployVersion": "Deploy a new version…",
  "fault.rollBack": "Roll back the new version",
  // The button beside fault.deployCause: a verb.
  "fault.rollBackAction": "Roll back",
  "fault.deployCause": "A new version of {label} went out. Roll it back to return to the old one.",
  "fault.needsDeployable": "needs a component that runs your code",
  "fault.preset": "Preset: {name}",
  "fault.addStep": "Add step",
  "fault.note": "Note",
  "fault.presets": "Drill presets",
  "fault.boundary": "Boundary outage",
  "fault.link": "Link partition",
  "fault.magnitude": "Magnitude",
  "examples.faultDrills": "Fault drills",
  "fault.chooseTarget": "Fault target “{target}” is unavailable. Choose an available target or remove this step.",
  "fault.slowCommand": "Fault › Slow down › {factor}×",
  "fault.failCommand": "Fault › Fail › {rate}%",
  "fault.workBudget": "Fault timeline affects too many nodes. Remove repeated outages or use smaller boundaries.",
  "fault.repairTarget": "Choose an available fault target, or remove the fault step.",
  "threads.sampling":
    "One held dot holds that many threads. Dot weight is reduced to fit whole dots in caller pools; Auto keeps at least four where possible.",
  "resilience.queueDetails": "Advanced · queue",
  "resilience.queueLimit": "Queue limit",
  "resilience.queueHint":
    "The limit counts waiting requests, excluding active work. Empty means unbounded. Requests waiting too long are refused with 503. Broker deliveries keep waiting at the broker.",
  "resilience.queueSummary": "Limit {limit} · {order}",
  "resilience.whenFull": "When full",
  "resilience.rejectNew": "Reject new",
  "resilience.dropOldest": "Drop oldest",
  "resilience.serve": "Serve",
  "resilience.oldestFirst": "Oldest first",
  "resilience.newestFirst": "Newest first",
  "resilience.maxWaitMs": "Shed after waiting",
  "resilience.priority": "Priority when shed",
  "resilience.critical": "Critical",
  "resilience.normal": "Normal",
  "resilience.sheddable": "Sheddable",
  "resilience.priorityHint": "Higher priority runs first. When full, lower-priority waiting requests are shed first.",
  // At a broker: messages whose delivery failed. They wait there and are then delivered again. Label of a count.
  "resilience.retryWaiting": "Waiting to retry",
  "resilience.shedCount": "{count, plural, one {# shed} other {# shed}}",
  "resilience.shedDetail": "Shed {count, number} since restart · refused with 503 (queue full or waited too long)",
  "resilience.queueOf": "{count, number} of {limit, number} queued",
  "resilience.fixShedding": "Limit the callee’s queue",
  "resilience.fixSheddingDetail":
    "Jittered backoff, a 20% retry budget, a circuit breaker and a bounded queue recover this replay.",
  "resilience.gallery": "Retries & breakers",
  "examples.fallbackSummary": "An outage three ways: with no protection, with a breaker and with a fallback",
  "examples.badReleaseSummary": "A bad version goes out: to a tenth of the shoppers first, then to everyone at once",
  "examples.retryStormSummary": "Retries, retry limits and circuit breakers",
  "examples.retryStormGallerySummary":
    "A brief slowdown: compare repeated calls, retry limits and a breaker that pauses failing calls.",
  "resilience.waitingLimits": "Waiting limits",
  "resilience.waitingLimitsHint": "Bound how long a request waits and how many connections it can use.",
  "resilience.retryTiming": "Retry timing",
  "resilience.retryTimingHint": "Wait between attempts and spread them out to avoid retrying together.",
  "resilience.retrySafety": "Retry safety & failure types",
  "resilience.retrySafetyHint": "Retry only failures the caller can handle and requests that are safe to repeat.",
  "resilience.extraCallsCapped":
    "Extra calls limited to {percent}% or {minimum, number} retries/s, whichever is greater, over 10 seconds",
  "resilience.poolDetails": "Pool & reply handling",
  "resilience.appearanceRouting": "Appearance & routing",
  "resilience.breakerBehaviour":
    "Pause new calls when at least {minimum, number} calls have been observed over {window} seconds and {percent}% fail; wait {seconds} seconds, then try {probes, number} calls.",
  "resilience.closedState": "Closed · calls allowed",
  "resilience.openState": "Open · failing fast",
  "resilience.testingState": "Testing · checking recovery",
  "resilience.failureScope": "Settled attempts failed since restart",
  "resilience.runBudgetRecovered": "{name} recovered: successful requests returned to {rate} and the queue drained.",
  "resilience.timelineJump": "Jump to {time}: {label}",
  "resilience.simulationTime": "Simulation time",
  "hover.recentThroughput": "Recent throughput",
  "hover.historyScope": "Last 10 seconds while pinned",
  "resilience.model": "Retries, backoff and budgets model (p3-w2)",
  "resilience.upgrade": "Preview retries model",
  "resilience.upgradeHint":
    "Saved retry policies now run. Each attempt has its own timeout; blocking calls hold their thread through backoff. Undo restores the previous model.",
  "resilience.upgradeCall": "{from} → {to}: {attempts, plural, one {# attempt} other {# attempts}} (a saved policy)",
  "resilience.upgradeSimulationCall":
    "{simulation}: {from} → {to}, {attempts, plural, one {# attempt} other {# attempts}} (a saved policy)",
  "resilience.upgradeNone": "Calls that will now retry: none.",
  "resilience.upgradeOther": "Calls with breakers or queue limits: none.",
  "resilience.keepOff": "Keep saved retries off (1 attempt)",
  "resilience.exportLoss": "Retries, circuit breakers and queue limits stop running.",
  "resilience.breakerSummary": "Breaker: {state} · {percent} of {count, number} settled attempts failed since restart",
  "resilience.breakerSummaryUnavailable": "Breaker: {state} · settled failure rate —",
  "resilience.breakerTitleUnavailable": "{from} → {to}: settled failure rate —",
  "resilience.breaker": "Circuit breaker",
  "resilience.on": "On",
  "resilience.addBreaker": "Add a circuit breaker",
  "resilience.removeBreaker": "Remove the circuit breaker",
  "resilience.breakerHint": "Fails calls fast while the callee keeps failing, then lets a few through to test it.",
  "resilience.breakerDetails": "Breaker details",
  "resilience.failurePercent": "Opens at",
  "resilience.windowMs": "Window",
  "resilience.minimumCalls": "Minimum calls",
  "resilience.slowCallMs": "Slow call threshold",
  "resilience.slowPercent": "Opens at slow calls",
  "resilience.troubleUnavailable": "Live issue detection couldn't be downloaded. Check your connection and retry.",
  "resilience.fixJitterDetail": "Sets 100 ms exponential backoff, capped at 2 s, with full jitter.",
  "resilience.fixDescription": "{reason} {changes}",
  "resilience.fixBudgetDetail": "Sets a 20% retry budget, at least 10 retries/s, plus jittered backoff.",
  "resilience.fixBreakerDetail":
    "Enables the breaker and sets a 20% retry budget plus jittered backoff. Tune these in the connection's Inspector.",
  "resilience.fixAttemptsDetail":
    "Sets two attempts, enables the breaker and sets a 20% retry budget plus jittered backoff. Tune these in the connection's Inspector.",
  "resilience.openMs": "Stays open",
  "resilience.halfOpenCalls": "Test calls",
  "resilience.breakerOpen": "● Open · failing fast · {seconds} s",
  "resilience.breakerTesting": "◐ Testing {sent} of {probes}",
  "resilience.breakerTitle":
    "{from} → {to}: {percent} of {count} settled attempts failed since restart. Open calls fail locally with 503 and are never retried.",
  "resilience.storm": "Retries are overloading {name}",
  "resilience.stormDetail":
    "{caller} sends {ratio} attempts per request over the last 10 seconds; {percent} of settled attempts failed since restart.",
  "resilience.stormStuck": "{detail} Still overloaded {seconds} s after the fault ended.",
  "resilience.fixJitter": "Use jittered backoff",
  "resilience.fixBudget": "Add a 20% retry budget",
  "resilience.fixAttempts": "Use 2 attempts",
  "resilience.runRecovered":
    "{name} recovered after the fault: the queue drained and calls are succeeding again. {count} calls failed fast at the breaker.",
  "resilience.runStuck": "{name} stayed overloaded after the fault: {ratio} attempts per request.",
  "resilience.retries": "Retries",
  "fallback.title": "Answer from a fallback",
  "fallback.hint":
    "When a call finally fails, the caller answers for itself: a cached value, a default, or a page without this part. Right for optional data, wrong for taking a payment.",
  "fallback.latency": "Time to answer",
  "fallback.latencyHint": "Added after the time the call already took. A timeout and a breaker keep that short.",
  // On a connection. {calls} is its other counts, already in words: "12 calls/s · fallback 40%".
  "fallback.pill": "{calls} · fallback {percent}",
  "fallback.pillOnly": "Fallback {percent}",
  // "Open": the circuit breaker on this connection is open, so no calls go through. {seconds} until it tests one.
  "fallback.pillOpen": "● Open · fallback {percent} · {seconds} s",
  // {title} is one or two whole sentences about the calls. {from} is the caller's name.
  // "Lately" is the last 10 seconds, or 20 when hardly anything happens.
  "fallback.pillLately":
    "{title} {from} answered {count, plural, one {# call} other {# calls}} from a fallback lately.",
  // How a request ended, and the label before a count: "Answered from a fallback: 12".
  "fallback.answered": "Answered from a fallback",
  // A request that was answered, but not with the full answer.
  "fallback.degraded": "Degraded",
  // {rate} is requests per second, like "4.1k/s". {count} requests.
  "fallback.verdict": "Handling {rate}; {count, number} so far with an answer from a fallback.",
  "fallback.callsLately":
    "{count, plural, one {# call} other {# calls}} answered from a fallback lately; none left unanswered.",
  "fallback.metric": "degraded (answered from a fallback)",
  // {reason} is fallback.reason: "Reviews: timed out".
  "fallback.trace": "answered from a fallback ({reason})",
  "fallback.beat": "{name} · answered from a fallback ({reason})",
  "fallback.note": "Answered from a fallback ({reason})",
  // Why a call to the node {callee} failed, in brackets: a name, a colon, then a short form that agrees with nothing, as
  // the name's gender and number aren't known. "breaker open": the circuit breaker on the calls to it.
  "fallback.reason":
    "{cause, select, down {{callee}: down} timeout {{callee}: timed out} throttled {{callee}: throttled} shed {{callee}: overloaded} breaker {{callee}: breaker open} other {{callee}: failed}}",
  "resilience.off": "Off",
  "resilience.attempts": "{count, plural, one {# attempt} other {# attempts}}",
  "resilience.retriesHint": "Each attempt has its own timeout. Retries add load when the callee is already struggling.",
  "resilience.backoff": "Wait before retrying",
  "resilience.growth": "Increase the wait",
  "resilience.fixed": "Fixed",
  "resilience.exponential": "Exponential (×2)",
  "resilience.maxBackoff": "Max backoff",
  "resilience.jitter": "Spread retries randomly (jitter)",
  "resilience.jitterNone": "None",
  "resilience.jitterEqual": "Equal",
  "resilience.jitterFull": "Full",
  "resilience.customJitter": "Custom ({percent}%)",
  "resilience.jitterHint": "Full jitter waits a random time up to the backoff, so callers don't retry in step.",
  "resilience.retryOn": "Retry on",
  "resilience.throttled": "Throttled (429)",
  "resilience.transient": "Transient (5xx)",
  "resilience.timeout": "Timed out",
  "resilience.idempotent": "Safe to repeat (idempotent)",
  "resilience.inferred": "Infer from request method",
  "resilience.yes": "Yes",
  "resilience.no": "No",
  "resilience.budget": "Retry budget",
  "resilience.noBudget": "No budget",
  "resilience.budgetPercent": "Extra calls allowed (%)",
  "resilience.budgetFloor": "Minimum retries per second",
  "resilience.budgetHint":
    "Over 10 seconds, extra calls are limited to the greater of this share of calls and the minimum retries/s allowance.",
  "resilience.pill": "{calls} · ↻ ×{ratio}{budget}",
  "resilience.budgetUsed": " · budget used",
  "resilience.pillTitle":
    "{from} sent {attempts} attempts/s for {requests} requests/s over the last 10 s · {retried, plural, one {# retry} other {# retries}} · {percent} of settled attempts failed since restart",
  "workspaceLive.threadsBusy": "Threads busy",
  "workspaceLive.working": "Working",
  "workspaceLive.callsTo": "Calls to {name}",
  "workspaceLive.failing": "Failing",
  "workspaceLive.retryPolicy": "{attempts, plural, one {# attempt} other {# attempts}} · {backoff} backoff · {budget}",
  "resilience.calls": "Calls",
  "resilience.retriedMetric": "Retry attempts",
  "resilience.amplificationMetric": "Attempts per request",
  "resilience.goodputMetric": "Goodput (successful responses/s)",
  "resilience.callsTo":
    "Calls to {name}, last 10 seconds: requests {requests} · attempts {attempts} (×{ratio}) · successful responses {goodput}",
  "resilience.policy":
    "{percent} of settled attempts failed since restart · {attempts, plural, one {# attempt} other {# attempts}} · wait {backoff} · {budget}",
  "resilience.budgetSummary": "{percent}% budget",
  "resilience.ambiguous": "{count, plural, one {# retry may have run twice} other {# retries may have run twice}}",
  "resilience.latencyBreakdown":
    "Time goes to: waiting on calls {calls} · backing off {backoff} · queued {queued} · work {work} · travel {travel}",
  "resilience.retryBeat": "↻ attempt {attempt} of {max} · after {backoff} ms backoff ({reason})",
  "threads.model": "Requests hold caller threads until their replies.",
  "threads.upgrade": "Upgrade model: requests wait",
  "threads.upgradeHint":
    "Requests will wait for every reply before sending Messages or replying upstream. Callers hold their threads; failures return to callers. Capacity includes the call time, excluding animation travel. Saved simulations use the same model.",
  "threads.heading": "Threads",
  "threads.whileWaiting": "While waiting",
  "threads.latency": "Latency",
  "threads.latencyBreakdown":
    "Time goes to: queued {queued} · waiting on calls {calls} · work {work} · travel {travel}",
  "threads.holds": "Holds a thread",
  "threads.frees": "Frees the thread",
  "threads.freeAction": "Free the thread while waiting",
  "threads.timeout": "Timeout",
  "threads.noTimeout": "No timeout",
  "threads.timeoutHint": "How long this call waits for a reply. A timeout fails the caller; downstream work continues.",
  "threads.addTimeout": "Add a timeout",
  "threads.pillTimeout": "✕ {count, number} timed out",
  "threads.busyMetric": "threads busy",
  "threads.waitingMetric": "threads waiting",
  "waitChecks.blockedName": "Runs out of threads",
  "waitChecks.blockedAbout":
    "At the diagram's rates, waiting on calls dominates thread hold time and exhausts the pool. Uses the live callout's same-seed verified fix.",
  "waitChecks.blindName": "CPU scaling misses waiting threads",
  "waitChecks.blindAbout": "A same-seed scenario rerun confirms a busy-thread scaling policy for a waiting caller.",
  "waitChecks.timeoutName": "Call has no timeout",
  "waitChecks.timeoutAbout":
    "A request to an outside API or model API has no deadline. Suggests the timeout the live callout uses, within the caller's thread budget.",
  "waitChecks.done": "{fix}: done",
  "waitChecks.deadlock": "Every thread can wait on the loop: deadlocked until a timeout breaks it.",
  "waitChecks.blindTitle": "{name} scales on CPU, but its threads wait",
  "waitChecks.timeoutTitle": "No timeout on the call to {name}",
  "waitChecks.blocked":
    "It holds a thread for {hold, number} ms per request ({waiting, number} ms waiting on {callee}). At {rate, number} req/s it needs {needed, number} threads; it has {slots, number} ({replicas, number} replicas × {concurrency, number}).",
  "waitChecks.blind":
    "{known, select, true {At full load it uses {cpu, number}% CPU against a {target, number}% target while the backlog grows.} other {CPU stays below its target while the backlog grows.}} A same-seed rerun confirmed scaling on busy threads.",
  "waitChecks.timeout":
    "{blocking, select, true {If it stalls, every thread waits.} other {If it stalls, the call stays in flight indefinitely.}}",
  "waitChecks.why": "Waiting calls retain resources. A timeout bounds waiting; it does not cancel downstream work.",
  "waitChecks.timeoutFix": "Add a {ms, number} ms timeout",
  "waitChecks.replicasFix": "Add replicas ({count, number}; fixed fleet)",
  "threads.timedOutMetric": "timed out",
  "threads.deadlocked": "Deadlocked: every thread waits on a loop. A timeout breaks the wait.",
  "examples.paymentTimeoutSummary": "A slow provider: compare timeouts and pools while order status keeps working",
  "threads.holdAction": "Hold a thread while waiting",
  "threads.simulation": "Simulation",
  "threads.pool": "Connection pool",
  "threads.uncapped": "No cap",
  "threads.poolHint":
    "Maximum calls in flight. Extra calls queue: Holds a thread keeps the thread; Frees the thread releases it. Waiting calls still use memory.",
  "examples.busySummary": "Compare CPU scaling, busy-thread scaling and freeing threads",
  "threads.replyHandling": "Reply handling time",
  "threads.replyHint": "A reply takes a thread again, ahead of new work, and uses 10% of the work's CPU cost.",
  "threads.inFlight":
    "{count, plural, one {# call in flight, no thread held} other {# calls in flight, no thread held}}",
  "threads.pillHeld": "⌛ {count, number} held",
  "threads.pillFlight": "↗ {count, number} in flight",
  // Calls to another component that failed, and nothing made up for it.
  "threads.pillFailed": "✕ {count, number} failed",
  "threads.freeCeiling":
    "{rate} req/s = {slots, number} {noun} ÷ {seconds} s per request ({work, number} ms work + {reply, number} ms reply handling)",
  "threads.exhausted": "{name} runs out of threads",
  "threads.exhaustedDetail": "{count, number} threads wait on {name}, while the queue grows.",
  "threads.memoryHint": "Calls in flight still use memory while their threads are free.",
  "threads.executions": "Executions",
  "threads.noun": "{kind, select, execution {executions} other {threads}}",
  "threads.busy": "{busy, number} of {slots, number} {noun} busy",
  "threads.waiting": "{working, number} working · {count, plural, one {# waiting} other {# waiting}} on {name}",
  "threads.noneWaiting": "{count, plural, one {# working · none waiting} other {# working · none waiting}}",
  "threads.ceilingLabel": "Ceiling",
  "threads.ceiling":
    "{rate} req/s = {slots, number} {noun} ÷ {seconds} s per request ({work, number} ms work + {call, number} ms call)",
  "threads.cycle": "Waiting calls form a loop; a finite ceiling cannot be calculated.",
  "threads.exportLoss": "Exporting to an older model discards request waits, deadlines and connection pools.",
  "examples.blockingSummary": "Threads wait, the queue grows, and CPU scaling stays quiet",
  "examples.requestsWait": "Requests that wait",
  "threads.unknownPool": "{busy, number} {noun} busy · capacity unknown",
  "hover.healthy": "Healthy",
  "hover.resolved": "No longer reported",
  "hover.attention": "Needs attention",
  "hover.card": "{name} · Live details",
  "hover.edge": "{from} → {to}",
  "hover.pin": "Enter or click to pin",
  "hover.pinned": "Pinned · Esc to close",
  "hover.loading": "Loading details…",
  "hover.failed": "Details could not be downloaded. Check your connection and retry.",
  "hover.retry": "Retry",
  "hover.downVerdict": "Down: new messages cannot be handled.",
  "health.labTitle": "Current health and past outcomes",
  "health.labDescription": "Steady traffic, a brief slowdown and a recovered circuit breaker.",
  "health.queueGrowing": "Queue is growing: work is arriving faster than it finishes.",
  "health.sinceRestart": "Since restart",
  "health.window":
    "Current conditions: failures in the last {seconds} seconds of simulation time (20 when hardly anything happens), sustained queue growth and current runtime state.",
  // The run is over: {verdict} is a whole sentence about its last seconds, such as "2 requests timed out."
  "health.atEnd": "When the run ended: {verdict}",
  "health.callsSucceeding": "Closed · calls succeeding",
  "health.breakerAttention": "A downstream breaker is open or testing recovery.",
  "hover.timeoutVerdict": "{count, plural, one {# request timed out.} other {# requests timed out.}}",
  "hover.threadsVerdict": "All {count} threads are busy; new work waits.",
  // The same, with nothing waiting in the queue.
  "hover.threadsBusy": "All {count} threads are busy.",
  // They were within the last three seconds, and are not now. There may have been fewer or more of them.
  "hover.threadsLately": "All threads were busy a moment ago.",
  // A database that works on a limited number of queries at once.
  "hover.queriesFull": "At its limit of {limit} queries at once; the next ones wait.",
  // It was within the last three seconds, and is not now.
  "hover.queriesLately": "It was at its limit of queries a moment ago.",
  // A queue or a lag that grew within the last three seconds, and doesn't now.
  "hover.grewLately": "Work piled up until a moment ago.",
  "hover.retryVerdict": "Retries amplify the load to {ratio}× the original requests.",
  "hover.lagVerdict": "Lag is growing: consumers are falling behind.",
  "hover.lossVerdict": "{count, plural, one {# message lost.} other {# messages lost.}}",
  "hover.failedVerdict":
    "{count, plural, one {# processing attempt failed; retries may recover.} other {# processing attempts failed; retries may recover.}}",
  "hover.memoryVerdict": "Memory demand exceeds the configured limit.",
  "hover.rejectedVerdict":
    "{count, plural, one {# request refused by admission limits.} other {# requests refused by admission limits.}}",
  "hover.unreadVerdict": "Nobody reads this yet: published messages are kept.",
  "hover.failoverVerdict": "Failing over: traffic waits for the standby.",
  "hover.pausedVerdict": "Paused: work resumes when this node is restored.",
  // {rate} is requests per second, like "4.1k/s". Earlier failures may still be listed below it.
  "hover.healthyNow": "Handling {rate}; no failures or losses in the last 10 seconds.",
  // A connection's card, when the component {name} it leads to is in trouble: "Payments: 3 messages lost."
  "hover.receiver": "{name}: {problem}",
  "hover.throughput": "Throughput",
  "hover.p95": "p95",
  "hover.threads": "Threads",
  "hover.cpu": "CPU",
  "hover.memory": "Memory",
  "hover.queue": "Queue",
  // Over "8/8": the queries a database works on, of the most it takes at once.
  "hover.queries": "Queries",
  // On a small label under the database: the same numbers, and how many wait.
  "hover.queriesNow": "{working}/{limit} queries · {waiting} waiting",
  "hover.queriesDetail":
    "Works on {working} of at most {limit} queries at once. {waiting} waiting, first come, first served.",
  "hover.inFlight": "In flight",
  "hover.lost": "Lost",
  "hover.processed": "Processed",
  "hover.routed": "Routed",
  "hover.enqueued": "Enqueued",
  "hover.written": "Written",
  "hover.received": "Received",
  "hover.passed": "Passed",
  "hover.capacity": "Capacity",
  "hover.assigned": "{active} of {total} working",
  "hover.labTitle": "Live: problem-first hover cards",
  "hover.labDescription":
    "Healthy services, exhausted threads, consumer lag and retrying calls. Hover or focus an item; Enter pins its details.",
  "hover.sent": "Sent",
  "hover.published": "Published",
  "hover.lag": "Max lag",
  "hover.kept": "Kept",
  // A topic where one key gets many of the messages (hotKeyShare). {number} is a partition's (or an AWS shard's) number.
  "hover.partitionLag":
    "{unit, select, shards {Shard} other {Partition}} {number, number}: {count} waiting. {others, plural, one {The other one: {rest}.} other {The other {others, number}: {rest}.}}",
  // Under a number in a narrow column, so at most about 12 characters: a broker's messages whose delivery failed and
  // that wait to be delivered again ("Waiting to retry" where there is room).
  "hover.toRetry": "To retry",
  "hover.groups": "Consumer groups",
  "hover.groupCount": "Groups",
  "hover.groupLag": "Lag by consumer group",
  "hover.outcomes": "Outcomes",
  "hover.latency": "Latency",
  "hover.calls": "Threads & calls",
  "hover.resources": "Resources",
  "hover.planning": "Configured estimate",
  "hover.requests": "Requests",
  "hover.attempts": "Attempts",
  "hover.goodput": "Goodput",
  "hover.retries": "Retries",
  "hover.timeouts": "Timeouts",
  "hover.noSamples": "No completed samples yet",
  "hover.workingWaiting": "{working} working · {waiting} waiting",
  "hover.waitingOn": "{count} waiting on {name}",
  "hover.noWaiting": "No calls waiting",
  "hover.holds": "Holds a thread",
  "hover.frees": "Frees the thread",
  "hover.readyDesired": "{ready} ready → {desired} desired",
  "hover.unknown": "Not measured",
  "hover.breaker": "Breaker state",
  "hover.breakerPending": "Runtime state is not available in this Simulation model.",
  "hover.history": "Recent throughput · {count, plural, one {# sample} other {# samples}}",
  "hover.live": "Live",
  "hover.blocked": "Blocked by a deny rule",
  "hover.fault": "Fault",
  "hover.details": "Details",
  "hover.editing": "Editing",
  "hover.units": "Units",
  "hover.readers": "{count, plural, one {# consumer group} other {# consumer groups}}",
  "hover.replicas": "Replicas",
  "hover.parallel": "Parallel per replica",
  "hover.unread": "Nobody reads this yet: it keeps every message. Lag is per consumer group, and it has none.",
  "hover.breakerNone": "No circuit breaker on this connection.",
  "hover.breakerOpenVerdict":
    "Breaker open: calls fail fast with 503 for {seconds, plural, one {# more second} other {# more seconds}}.",
  "hover.breakerTestingVerdict": "Breaker testing the callee: {settled} of {probes} test calls settled.",
  "hover.breakerOpenFor": "Tests the callee again in {seconds, plural, one {# second} other {# seconds}}.",
  "hover.breakerProbes": "{settled} of {probes} test calls settled · {inFlight} in flight",
  "hover.messageVerdict": "Messages are handed off; the sender doesn't wait for a reply.",
  "hover.flowVerdict": "Not simulated as a waiting call; no caller thread is held.",
  "hover.dependencyVerdict": "A dependency: no messages or requests flow over it in Live.",
  "hover.delivered": "Delivered",
  "hover.deadLettered": "Moved to the dead-letter queue",
  "hover.historySummary": "Now {latest} · low {low} · peak {peak}",
  "hover.historyValues": "Throughput each second, oldest first: {values}",
  "route.shaped": "shaped by hand",
  "route.reset": "Reset route",
  "route.resetLine": "Reset route (line)",
  "route.resetSelection": "Reset routes of the selection",
  "route.resetButton": "Reset",
  "route.automatic": "Automatic",
  "route.bends": "Shaped by hand · {count, plural, one {# bend} other {# bends}}",
  "tutorials.quickAdd.title": "Add without the rail",
  "tutorials.quickAdd.coach.pointerSummary": "Select the browser, click its [+], then choose Service.",
  "tutorials.quickAdd.coach.keyboardSummary": "Select the browser, press [Alt]+[→], then [Enter] to choose Service.",
  "tutorials.quickAdd.coach.pickService": "Service is already found: press [Enter], or click it.",
  "tutorials.quickAdd.coach.growChip":
    "Click this [+] to add the next node, connected. Or drag it to where the node should go.",
  "tutorials.quickAdd.coach.selectApp": "Click Web Browser to select it.",
  "tutorials.quickAdd.coach.altArrow": "Press [Alt]+[→] to add the next node after it.",
  "tutorials.quickAdd.coach.focusApp": "Select Web Browser: click it, or press [Tab] until it's focused.",
  "tutorials.quickAdd.coach.dbPointerSummary": "Select Web API, click its [+], type “postgres”, then press [Enter].",
  "tutorials.quickAdd.coach.dbKeyboardSummary": "Select Web API, press [Alt]+[→], type “postgres”, then press [Enter].",
  "tutorials.quickAdd.coach.pickPostgres": "Type “postgres”, then press [Enter].",
  "tutorials.quickAdd.coach.growChipApi": "Click this [+] to add the next node after Web API.",
  "tutorials.quickAdd.coach.selectApi": "Click Web API to select it.",
  "tutorials.quickAdd.coach.focusApi": "Select Web API: click it, or press [Tab] until it's focused.",
  "tutorials.coach.pointer": "Pointer",
  "tutorials.coach.keyboard": "Keyboard",
  "tutorials.coach.menu": "Menu",
  "tutorials.coach.ways": "Ways to do this step",
  "tutorials.coach.stuck": "Stuck?",
  "tutorials.coach.nudge": "Taking a while? Any of these moves you on.",
  "tutorials.coach.hint": "Hint",
  "tutorials.coach.doIt": "Do it for me",
  "tutorials.coach.searchThenEnter": "Search for the node in the instruction, then press [Enter].",
  "tutorials.coach.selectSource": "Select this node to reveal its [+].",
  "tutorials.coach.growKeyboard":
    "Focus the source node, press [Alt]+[→], search for the next node, then press [Enter]. Name it as instructed.",
  "tutorials.coach.connectKeyboard":
    "Focus the source node, press [Shift]+[F10], choose Connect to, then the destination. To fix a dot, use the connection menu: Route → From side or To side.",
  "tutorials.coach.reconnectKeyboard":
    "Focus the connection, press [Shift]+[F10], then choose Reconnect → To and the destination.",
  "tutorials.coach.chooseDestination": "Choose the destination named in the step.",
  "tutorials.coach.hintFallback":
    "Follow the highlighted control. Show me brings it into view; Do it for me completes this step.",
  "tutorials.coach.rightArrow": "Right arrow",
  "tutorials.coach.leftArrow": "Left arrow",
  "tutorials.coach.upArrow": "Up arrow",
  "tutorials.coach.downArrow": "Down arrow",
  "tutorials.coach.noHint": "Another way: {route}",
  "tutorials.quickAdd.diagramTitle": "Quick-add practice",
  "tutorials.quickAdd.apiName": "Web API",
  "tutorials.quickAdd.addAppTitle": "Add a browser",
  "tutorials.quickAdd.addAppGoal": "Double-click empty canvas, type “{query}” in quick-add, then press Enter.",
  "tutorials.quickAdd.addAppDone": "Quick-add puts recent stencils first.",
  "tutorials.quickAdd.growTitle": "Grow the flow",
  "tutorials.quickAdd.growGoal": "Select the browser, press Alt+→, pick Service, then press Enter.",
  "tutorials.quickAdd.growDone": "Alt+arrow grows the flow one gap away.",
  "tutorials.quickAdd.nameApiTitle": "Name the API",
  "tutorials.quickAdd.nameApiGoal": "In Label, type “{name}”, then press Enter.",
  "tutorials.quickAdd.nameApiDone": "A connected pick opens its name in the property sheet.",
  "tutorials.quickAdd.growDbTitle": "Add PostgreSQL",
  "tutorials.quickAdd.growDbGoal": "Select {name}, press Alt+→, pick PostgreSQL, then press Enter.",
  "tutorials.dotsAndSides.title": "Connect from a dot, and reconnect an end",
  "tutorials.dotsAndSides.diagramTitle": "Connection practice",
  "tutorials.dotsAndSides.appName": "Web Browser",
  "tutorials.dotsAndSides.aName": "Service A",
  "tutorials.dotsAndSides.bName": "Service B",
  "tutorials.dotsAndSides.connectTitle": "Connect to the body",
  "tutorials.dotsAndSides.connectGoal": "Drag the browser’s right dot onto the body of Service A.",
  "tutorials.dotsAndSides.connectDone":
    "A dot fixes the starting side; a body drop picks the other side automatically.",
  "tutorials.dotsAndSides.sideTitle": "Fix the top side",
  "tutorials.dotsAndSides.sideDone": "Dropping on a dot fixes that end’s side without adding another connection.",
  "tutorials.dotsAndSides.reconnectTitle": "Reconnect the end",
  "tutorials.dotsAndSides.reconnectDone": "Reconnect keeps the connection’s label, relationship and settings.",
  "tutorials.insertOnEdge.title": "Put a gateway between them",
  "tutorials.insertOnEdge.summary": "Insert an API gateway into an existing Request.",
  "tutorials.insertOnEdge.diagramTitle": "Gateway practice",
  "tutorials.insertOnEdge.appName": "Mobile App",
  "tutorials.insertOnEdge.apiName": "Service",
  "tutorials.insertOnEdge.gatewayName": "API Gateway",
  "tutorials.insertOnEdge.edgeLabel": "Request",
  "tutorials.insertOnEdge.finish": "Insert node puts a gateway in the flow while preserving the connection’s meaning.",
  "tutorials.insertOnEdge.insertTitle": "Insert a gateway",
  "tutorials.insertOnEdge.insertGoal":
    "Right-click the Request connection, open Insert node ▸, type “{query}”, pick Amazon API Gateway, then press Enter.",
  "tutorials.insertOnEdge.insertDone": "Insert splits the connection around the new node and keeps its relationship.",
  "tutorials.insertOnEdge.nameTitle": "Name the gateway",
  "tutorials.insertOnEdge.nameGoal": "In Label, type “{name}”, then press Enter.",
  "tutorials.insertOnEdge.nameDone": "The inserted node and its name share one undo step.",
  "tutorials.propertySheet.title": "Name, subtitle and a description",
  "tutorials.propertySheet.diagramTitle": "Property sheet practice",
  "tutorials.propertySheet.apiName": "Service",
  "tutorials.propertySheet.paymentsName": "Payments",
  "tutorials.propertySheet.subtitleValue": "Node.js",
  "tutorials.propertySheet.descriptionValue": "Accepts payments and records their status.",
  "tutorials.propertySheet.openTitle": "Open the property sheet",
  "tutorials.propertySheet.openDone": "Double-click, F2 and Enter open the same property sheet.",
  "tutorials.propertySheet.nameTitle": "Name the service",
  "tutorials.propertySheet.nameGoal": "In Label, type “{name}”, then press Enter.",
  "tutorials.propertySheet.nameDone": "The name is saved as you type; Enter finishes naming.",
  "tutorials.propertySheet.subtitleTitle": "Add a subtitle",
  "tutorials.propertySheet.subtitleGoal": "In Subtitle, type “{name}”, then press Enter.",
  "tutorials.propertySheet.subtitleDone": "Subtitle adds a second line without changing the stencil.",
  "tutorials.propertySheet.descriptionTitle": "Describe the service",
  "tutorials.propertySheet.descriptionDone": "Description keeps longer notes with the node and supports Markdown.",
  "tutorials.requestVsMessage.title": "Make the call a Message",
  "tutorials.requestVsMessage.summary": "Draw a Message, then change a Request and watch traffic continue.",
  "tutorials.requestVsMessage.diagramTitle": "Request and Message practice",
  "tutorials.requestVsMessage.appName": "Mobile App",
  "tutorials.requestVsMessage.apiName": "Orders API",
  "tutorials.requestVsMessage.topicName": "Orders Topic",
  "tutorials.requestVsMessage.edgeLabel": "Place order",
  "tutorials.requestVsMessage.simulationTitle": "Steady orders",
  "tutorials.requestVsMessage.example": "Open the blocking call example",
  "tutorials.requestVsMessage.finish":
    "A Request holds its caller while waiting for a reply. A Message lets the caller continue.",
  "tutorials.requestVsMessage.connectTitle": "Publish to the topic",
  "tutorials.requestVsMessage.connectGoal": "Drag Orders API’s right dot onto Orders Topic.",
  "tutorials.requestVsMessage.connectDone": "A connection into a topic starts as a Message.",
  "tutorials.requestVsMessage.liveTitle": "Go live",
  "tutorials.requestVsMessage.liveGoal": "Click Go live, then choose Steady orders in the Simulations picker.",
  "tutorials.requestVsMessage.liveDone": "The saved simulation replays the same seeded traffic.",
  "tutorials.requestVsMessage.watchTitle": "Watch the topic",
  "tutorials.requestVsMessage.watchGoal": "Hover Orders Topic and watch at least 10 messages arrive.",
  "tutorials.requestVsMessage.flipTitle": "Make the call a Message",
  "tutorials.requestVsMessage.flipGoal": "Right-click the Request connection, open Relationship ▸, then pick Message.",
  "tutorials.requestVsMessage.flipDone": "A Request holds the caller while it waits; a Message does not.",
  "tutorials.requestVsMessage.watchApiTitle": "Watch the API",
  "tutorials.requestVsMessage.watchApiGoal": "Hover Orders API: messages keep arriving after the relationship changes.",
  "tutorials.boundaries.title": "Group services in a boundary",
  "tutorials.boundaries.summary": "Select services, add a boundary, and bring another service inside.",
  "tutorials.boundaries.finish": "Boundaries give services membership; Fit to contents keeps the box close to them.",
  "tutorials.boundaries.diagramTitle": "Drawing practice",
  "tutorials.boundaries.service1": "Service 1",
  "tutorials.boundaries.service2": "Service 2",
  "tutorials.boundaries.service3": "Service 3",
  "tutorials.boundaries.boundaryName": "Checkout",
  "tutorials.boundaries.selectTitle": "Select two services",
  "tutorials.boundaries.selectGoal": "Click Service 1, then Shift+click Service 2.",
  "tutorials.boundaries.selectTip": "Click Service 1, then Shift+click Service 2.",
  "tutorials.boundaries.selectDone": "Shift+click adds to the selection.",
  "tutorials.boundaries.groupTitle": "Add a boundary",
  "tutorials.boundaries.groupGoal": "Press Ctrl+G to add a boundary around the selected services.",
  "tutorials.boundaries.groupTip": "Press Ctrl+G to add a boundary around the selected services.",
  "tutorials.boundaries.groupDone": "A boundary holds its members and moves them together.",
  "tutorials.boundaries.nameTitle": "Name the boundary",
  "tutorials.boundaries.nameGoal": "Name the boundary {name} in Label, then press Enter.",
  "tutorials.boundaries.nameTip": "Name the boundary {name} in Label, then press Enter.",
  "tutorials.boundaries.nameDone": "A boundary name explains what its members share.",
  "tutorials.boundaries.dragInTitle": "Bring a service inside",
  "tutorials.boundaries.dragInGoal": "Drag Service 3 into the boundary, between its members.",
  "tutorials.boundaries.dragInTip": "Drag Service 3 into the boundary, between its members.",
  "tutorials.boundaries.dragInDone": "Dropping a service inside a boundary makes it a member.",
  "tutorials.boundaries.fitTitle": "Fit to contents",
  "tutorials.boundaries.fitGoal": "Right-click the boundary label and pick Fit to contents, then click Done.",
  "tutorials.boundaries.fitTip": "Right-click the boundary label and pick Fit to contents, then click Done.",
  "tutorials.boundaries.fitDone": "Fit to contents trims unused space around the members.",
  "tutorials.annotate.title": "Titles, notes and zones",
  "tutorials.annotate.diagramTitle": "Drawing practice",
  "tutorials.annotate.titleTitle": "Add a title",
  "tutorials.annotate.titleTip": "{annotate} → {tool}. Type your text, then press {escape}.",
  "tutorials.annotate.titleDone": "Text puts a title or caption directly on the canvas.",
  "tutorials.annotate.noteTitle": "Add a note",
  "tutorials.annotate.noteTip": "{annotate} → {tool}. Type your text, then press {escape}.",
  "tutorials.annotate.noteDone": "Notes explain a decision without changing Live.",
  "tutorials.annotate.zoneTitle": "Mark a zone",
  "tutorials.annotate.zoneTip": "{annotate} → {tool}. Press {escape}.",
  "tutorials.annotate.zoneDone": "A zone is only a visual region: nothing belongs to it.",
  "tutorials.annotate.titleText": "Checkout overview",
  "tutorials.annotate.noteText": "Requests enter here.",
  "tutorials.dependencies.title": "Secrets aren’t flows",
  "tutorials.dependencies.summary": "Draw a Secret dependency and hide dependencies from the view.",
  "tutorials.dependencies.finish": "Flows carry messages. Secret dependencies document what a service needs.",
  "tutorials.dependencies.drawTitle": "Draw a secret dependency",
  "tutorials.dependencies.drawGoal": "Drag the service’s right dot onto Key Vault.",
  "tutorials.dependencies.drawTip": "Drag the service’s right dot onto Key Vault.",
  "tutorials.dependencies.drawDone": "A connection into Key Vault becomes Secret: it carries no messages.",
  "tutorials.dependencies.hideTitle": "Hide dependencies",
  "tutorials.dependencies.hideGoal": "Right-click empty canvas, open Show, then turn off Dependencies.",
  "tutorials.dependencies.hideTip": "Right-click empty canvas, open Show, then turn off Dependencies.",
  "tutorials.dependencies.hideDone": "Dependencies can be hidden without removing them from the diagram.",
  "tutorials.arrange.title": "Tidy up a messy diagram",
  "tutorials.arrange.summary": "Use a selection box, Align and Tidy up.",
  "tutorials.arrange.finish": "Select a region to arrange just that part of a diagram.",
  "tutorials.arrange.diagramTitle": "Drawing practice",
  "tutorials.arrange.service1": "Service 1",
  "tutorials.arrange.service2": "Service 2",
  "tutorials.arrange.service3": "Service 3",
  "tutorials.arrange.service4": "Service 4",
  "tutorials.arrange.service5": "Service 5",
  "tutorials.arrange.boxTitle": "Select a region",
  "tutorials.arrange.boxGoal": "Drag a selection box on empty canvas around at least four services.",
  "tutorials.arrange.boxTip": "Drag a selection box on empty canvas around at least four services.",
  "tutorials.arrange.boxDone": "A selection box picks the things it touches.",
  "tutorials.arrange.alignTitle": "Align middles",
  "tutorials.arrange.alignGoal": "Right-click a selected service, open Align, and pick Vertical middles.",
  "tutorials.arrange.alignTip": "Right-click a selected service, open Align, and pick Vertical middles.",
  "tutorials.arrange.alignDone": "Vertical middles puts the selected services on one horizontal line.",
  "tutorials.arrange.tidyTitle": "Tidy up",
  "tutorials.arrange.tidyGoal": "Right-click a selected service and pick Tidy up, then click Done.",
  "tutorials.arrange.tidyTip": "Right-click a selected service and pick Tidy up, then click Done.",
  "tutorials.arrange.tidyDone": "Tidy up arranges only the selection and leaves other things in place.",
  "tutorials.commandPalette.title": "Everything from Ctrl+K",
  "tutorials.commandPalette.diagramTitle": "Drawing practice",
  "tutorials.commandPalette.service1": "Service 1",
  "tutorials.commandPalette.service2": "Service 2",
  "tutorials.commandPalette.addTitle": "Add from Ctrl+K",
  "tutorials.commandPalette.addDone": "Ctrl+K finds stencils as well as actions.",
  "tutorials.commandPalette.gotoTitle": "Go to a node",
  "tutorials.commandPalette.gotoGoal": "Press Ctrl+K, search for {query}, then pick the topic’s name.",
  "tutorials.commandPalette.gotoTip": "Press Ctrl+K, search for {query}, then pick the topic’s name.",
  "tutorials.commandPalette.gotoDone": "Choosing a node in Ctrl+K selects it and brings it into view.",
  "tutorials.sharePresent.presentTitle": "Present the diagram",
  "tutorials.sharePresent.presentTip":
    "Click Present to hide editing controls. Press Escape when you are ready to return.",
  "tutorials.sharePresent.presentDone": "Present hides editing controls so the diagram reads clearly in a meeting.",
  "tutorials.sharePresent.leaveTitle": "Return to editing",
  "tutorials.sharePresent.leaveGoal": "Press Escape to leave Present and return to this tutorial.",
  "tutorials.sharePresent.leaveTip": "Press Escape to leave Present and return to this tutorial.",
  "tutorials.sharePresent.leaveDone": "Escape returns you to editing the same diagram.",
  "tutorials.sharePresent.shareTitle": "Choose private sharing",
  "tutorials.sharePresent.shareTip":
    "Open File and choose Share. Interactive HTML is the safest first row: a file you control, with an optional password.",
  "tutorials.sharePresent.shareDone": "Share offers Interactive HTML first; opening Share saves and sends nothing.",
  "whatBreaks.open": "What breaks first?",
  "whatBreaks.openHint": "Take each component down in turn and see which outage costs the most",
  "whatBreaks.stop": "Stop",
  "whatBreaks.stopHint": "Stop trying components (Esc)",
  "whatBreaks.again": "Run again",
  "whatBreaks.starting": "Playing the traffic with every component up…",
  "whatBreaks.running": "Taking components down: {done, number} of {total, number} tried…",
  "whatBreaks.done":
    "Took down {count, plural, =1 {# component} one {# component, one at a time} other {# components, one at a time}}.",
  "whatBreaks.nothing":
    "{count, plural, =1 {Took down # component} one {Took down # component, one at a time} other {Took down # components, one at a time}}: nothing was lost, and everything caught up.",
  "whatBreaks.stopped": "Stopped after {done, number} of {total, number} components: this ranking isn't complete.",
  "whatBreaks.outOfTime":
    "Out of time after {done, number} of {total, number} components: this ranking isn't complete.",
  "whatBreaks.tooBigEarly":
    "This traffic got too big to play after {done, number} of {total, number} components: this ranking isn't complete.",
  // Under a result that isn't complete: goes on with what wasn't tried.
  "whatBreaks.rest": "Try the rest",
  "whatBreaks.restHint": "Keeps these results and goes on with what wasn't tried",
  // The switch between the three rankings.
  "whatBreaks.kinds": "What goes down",
  "whatBreaks.components": "Components",
  "whatBreaks.boundaries": "Boundaries",
  "whatBreaks.connections": "Connections",
  // {name}: a component, a boundary, or a connection ("Orders API → Payments").
  "whatBreaks.runningOne": "Playing the outage of “{name}”…",
  "whatBreaks.runningMore":
    "Every component tried. Boundaries and connections: {done, number} of {total, number} tried…",
  // After whatBreaks.done or whatBreaks.nothing, as a sentence of its own.
  "whatBreaks.alsoTried":
    "Also tried {count, plural, one {# boundary or connection} other {# boundaries and connections}}.",
  "whatBreaks.only": "Only “{name}” was tried.",
  "whatBreaks.onlyNothing": "No messages reach “{name}” in this run, so its outage shows nothing.",
  "whatBreaks.someTried": "{done, number} of {total, number} tried: this ranking isn't complete.",
  "whatBreaks.moreStopped":
    "Stopped. Every component was tried, and {done, number} of {total, number} boundaries and connections.",
  "whatBreaks.moreOutOfTime":
    "Out of time. Every component was tried, and {done, number} of {total, number} boundaries and connections.",
  "whatBreaks.moreTooBig":
    "This traffic got too big to play. Every component was tried, and {done, number} of {total, number} boundaries and connections.",
  "whatBreaks.stoppedEarly": "Stopped before any component was tried.",
  "whatBreaks.edited": "Stopped: the diagram changed.",
  "whatBreaks.stale": "This result is from before your last edit.",
  "whatBreaks.otherTraffic": "This result isn't for “{traffic}”. Run again with this traffic.",
  "whatBreaks.noTraffic":
    "No messages to lose yet. Add a source that sends to a component, or a simulation with traffic, then try again.",
  // Before buttons such as "Send traffic into Web app".
  "whatBreaks.nothingSends": "No messages to lose yet: nothing is sending traffic.",
  "whatBreaks.noTrafficHere": "This traffic sends nothing to a component in its first 45 seconds. Pick other traffic.",
  "whatBreaks.tooBig": "This traffic is too big to play here.",
  "whatBreaks.failed": "Couldn't play the outages.",
  "whatBreaks.unsupported": "This browser can't play the outages in the background.",
  "whatBreaks.assumeOwn":
    "Each one down for {seconds, number} s, at the traffic on the diagram. It simulates the diagram, not your real system.",
  "whatBreaks.assumeSaved":
    "Each one down for {seconds, number} s, {start} s into “{simulation}”, without that simulation's own outages. It simulates the diagram, not your real system.",
  "whatBreaks.losesAnyway": "This traffic loses messages even with nothing down. The outages below are on top of that.",
  "whatBreaks.pilesUp":
    "With nothing down, messages already come in faster than they're handled, so these percentages are rough.",
  "whatBreaks.traffic": "Traffic",
  "whatBreaks.ownRates": "As on the diagram",
  "whatBreaks.shareTitle": "Traffic that didn't arrive",
  "whatBreaks.ranking": "Worst outages first",
  "whatBreaks.missing": "{percent} of the traffic didn't arrive",
  "whatBreaks.missingSmall": "Under {percent} of the traffic didn't arrive",
  "whatBreaks.shareSmall": "under {percent}",
  // Nearly all of it, and not all: the same two for {percent} = 99%.
  "whatBreaks.missingLarge": "Over {percent} of the traffic didn't arrive",
  "whatBreaks.shareLarge": "over {percent}",
  // In the place of a percentage of the traffic, when there is none: "no part". Not about sharing.
  "whatBreaks.shareNone": "no percentage",
  "whatBreaks.noShare": "No percentage: in this diagram, its messages aren't on the way to where traffic ends",
  "whatBreaks.lost": "{count, plural, =0 {No messages lost} one {# message lost} other {# messages lost}}",
  // In the place of whatBreaks.lost, when attempts failed and no message was lost in the end, or nobody can tell.
  "whatBreaks.attemptsFailed": "{count, plural, one {# attempt failed} other {# attempts failed}}",
  "whatBreaks.deadLettered":
    "{count, plural, one {# message went to a dead-letter queue} other {# messages went to a dead-letter queue}}",
  "whatBreaks.refused":
    "{count, plural, one {# message turned away by a limit} other {# messages turned away by a limit}}",
  "whatBreaks.waiting":
    "{count, plural, one {# message still held up at the end} other {# messages still held up at the end}}",
  "whatBreaks.callers": "Callers hit: {names}",
  // {count} more callers, at the end of the list in whatBreaks.callers.
  "whatBreaks.callersRest": "{count, number} more",
  // In a list of names: {count} components are called {name}.
  "whatBreaks.severalNamed": "{name} (×{count, number})",
  "whatBreaks.noCallers": "No callers hit",
  "whatBreaks.recoveredAtOnce": "Back to normal as soon as it came back",
  "whatBreaks.recovered": "Back to normal {seconds} s after it came back",
  "whatBreaks.notRecovered": "Not back to normal {seconds} s after it came back",
  // Trouble comes and goes, or there was some just before the simulation ended.
  "whatBreaks.recoveryUnknown": "The simulation can't tell when it's back to normal",
  "whatBreaks.failedExpectation": "Expectation no longer met: {label}",
  "whatBreaks.play": "Play this outage",
  "whatBreaks.playHint": "Opens Live and plays it. Nothing is added to the diagram.",
  "whatBreaks.playStale": "The diagram changed: run again first",
  "whatBreaks.playUnavailable": "Live isn't available here.",
  // In the open row of a component: tries changes to its settings in the same outage.
  "whatBreaks.help": "What would help?",
  "whatBreaks.helpHint": "Replay this outage with one setting changed at a time and see what each does",
  // In the open row of any outage: opens a page to run it as a drill (an exercise, a "game day").
  "whatBreaks.drillSheet": "Drill sheet…",
  "whatBreaks.drillSheetHint": "One page to run this outage as a drill: what to expect, what to watch and when to stop",
  // A component in the ranking, with the boundary it's in: "PSP router, in Payments". Shown when the boundary is
  // collapsed, or when another component has the same name.
  "whatBreaks.inBoundary": "{name}, in {boundary}",
  // A connection in the ranking, by the components at its two ends.
  "whatBreaks.connection": "{from} → {to}",
  // The same with its own label, when several connect the same two.
  "whatBreaks.connectionLabelled": "{from} → {to}: {label}",
  "whatBreaks.simulationCut": "{name} cut for {seconds, number} s",
  // In a boundary that went down: what sends the traffic, and other companies' services.
  "whatBreaks.keeps": "Kept going: {names}",
  "whatBreaks.sameAsTarget": "Cutting these does about the same as an outage of what they lead to:",
  "whatBreaks.beyondBoundaries":
    "{count, plural, one {# less busy boundary wasn't tried.} other {# less busy boundaries weren't tried.}}",
  "whatBreaks.beyondConnections":
    "{count, plural, one {# less busy connection wasn't tried.} other {# less busy connections weren't tried.}}",
  "whatBreaks.simulation": "{name} down for {seconds, number} s",
  "whatBreaks.select": "Select it",
  // {count} more of a list: of outages in the ranking, or of components.
  "whatBreaks.more": "{count, plural, one {Show # more} other {Show # more}}",
  "whatBreaks.safe": "Nothing lost, and caught up by the end:",
  "whatBreaks.fallbackOnly": "Nothing lost, but some answers came from a fallback:",
  "whatBreaks.fallback": "Answered from a fallback: {names}",
  "whatBreaks.fallbackCaller": "{name}, {count, plural, one {# request} other {# requests}}",
  "whatBreaks.untried": "Not tried:",
  "whatBreaks.rare": "Not tried, as too few messages reach them to show up in this run:",
  "whatBreaks.idle": "Not tried, as no messages reach them:",
  "whatBreaks.about": "How it's worked out",
  "whatBreaks.aboutArrived":
    "A message has arrived when a store has it, when the last component on its way has handled it, or when a caller waiting for an answer gets one, from a cache or a fallback too. Dead letters, monitoring and topics nobody reads don't count.",
  "whatBreaks.aboutShare":
    "100% is all that the traffic of those {seconds, number} s normally delivers, in every place where traffic ends and however long it takes to get there. Every arrival counts the same, so a busy log feed weighs more than a small checkout flow.",
  "whatBreaks.aboutRank":
    "Ordered by the share still missing when the run ended, then by messages lost, then by the slower recovery.",
  "whatBreaks.aboutLost":
    "Each lost message counts once, however many of its copies were lost and however many callers waited for it. Where attempts failed and no message was lost in the end, a row says how many attempts failed.",
  "whatBreaks.aboutBaseline":
    "Both runs send the same messages with the same luck, so each message is compared with itself, and only what the outage changed counts. While the run goes on, a message less than a second late counts as on time. When it ends, whatever is still on its way and normally had arrived counts as held up. This is one run, and Live plays another: near its limits, a system can rank differently each time.",
  "whatBreaks.aboutBaselineLoses":
    "Where messages are lost or held up even with nothing down, an outage also changes which ones get through. One that gets through in the place of another like it isn't counted as missing.",
  "whatBreaks.aboutLeftOut": "Sources, clients and monitoring aren't taken down.",
  "whatBreaks.aboutBoundaries":
    "A boundary goes down with everything in it, also in boundaries inside it. Sources and clients keep sending, and somebody else's services keep going unless the boundary holds nothing else. Not in the list: boundaries with fewer than two components that messages reach, with the same ones as a boundary inside them, or with all of your components.",
  "whatBreaks.aboutConnections":
    "Nothing gets across a cut connection, in either direction, and nobody is told: a caller waits until its own time limit, if it has one. Not in the list: the only way into a component, unless a caller waits for its answer, as that component's outage says the same.",
  "whatBreaks.aboutCut":
    "Only the first minute of this simulation is played, so its end-of-run expectations aren't checked.",
  // What would help?: the same outage again, with one change at a time.
  "whatHelps.starting": "Replaying this outage…",
  // What the component goes through, as a choice of two: it's down, or it takes {times} times as long for everything.
  "whatHelps.trouble": "Try the changes while it is",
  "whatHelps.down": "Down",
  "whatHelps.slow": "{times, number}× slower",
  // What the slowdown does with nothing changed. {share}: "44%". {back}: "at once", "after 2 s", "not within 15 s" or "not clear".
  "whatHelps.slowDid":
    "{times, number}× slower for {seconds, number} s, with nothing changed: {share} of the traffic hadn't arrived by the end of the run. Back to normal: {back}. How long answers took isn't compared.",
  "whatHelps.running": "Trying one change at a time: {done, number} of {total, number}…",
  "whatHelps.doneAlone": "{count, plural, one {Tried # change.} other {Tried # changes, each alone.}}",
  "whatHelps.nothing":
    "There is nothing to try: this version only changes settings of a component and of the calls to it.",
  "whatHelps.stopped": "Stopped after {done, number} of {total, number} changes.",
  "whatHelps.stoppedEarly": "Stopped before anything was tried.",
  "whatHelps.outOfTime": "Out of time after {done, number} of {total, number} changes.",
  "whatHelps.traffic": "Too few messages reach it in this run to compare.",
  "whatHelps.stale": "From before your last edit. Undo it, or run What breaks first? again, to try another change.",
  "whatHelps.stopHint": "Stop trying changes (Esc)",
  // Over the list. Each line says "33% → 20%": the traffic that didn't arrive, without and with the change.
  "whatHelps.column": "Traffic that didn't arrive, before → after",
  // The same for a slowdown, in which most of what is missing is only late.
  "whatHelps.columnSlow": "Traffic that hadn't arrived by the end of the run, before → after",
  // {before}, {after}: percentages. Shown from left to right in every language, so keep the arrow.
  "whatHelps.change": "{before} → {after}",
  // The same two for a screen reader.
  "whatHelps.less": "{after} of the traffic didn't arrive, down from {before}",
  "whatHelps.more": "{after} of the traffic didn't arrive, up from {before}",
  // The same two for a slowdown, in which most of what is missing is only late.
  "whatHelps.lessSlow": "{after} of the traffic hadn't arrived by the end of the run, down from {before}",
  "whatHelps.moreSlow": "{after} of the traffic hadn't arrived by the end of the run, up from {before}",
  // For a screen reader, where about as much is missing and only something else changed.
  "whatHelps.sameShare": "about as much of the traffic is missing: {before} without the change, {after} with it",
  "whatHelps.noDifference": "no clear difference",
  "whatHelps.tooBigOne": "too big to play",
  // In place of "33% → 20%", when one of the runs has no percentage.
  "whatHelps.noShare": "the share couldn't be measured",
  // The same place. One consumer of a queue gave up on a message and another got it, or they shared it, so what was done twice isn't known.
  "whatHelps.unsure": "can't tell: several components shared the same work",
  // The same place: it helps some of those who send or get the traffic, and costs others.
  "whatHelps.mixed": "more arrives in one place, less in another",
  // The same place, when the percentages don't show it: somebody who sends or gets the traffic gets less, and nobody more; or the other way round.
  "whatHelps.lessArrives": "less arrives",
  "whatHelps.moreArrives": "more arrives",
  // The changes, as titles in the list. {time}: "20 ms", "1.5 s".
  "whatHelps.timeout": "Timeout of {time}",
  "whatHelps.retry": "Retries with a limit",
  "whatHelps.retryLimit": "A limit on the retries",
  "whatHelps.fallback": "Answers from a fallback",
  "whatHelps.replicas": "One more replica ({count} in all)",
  // {count}: what the diagram is set to. {running}: how many of them the simulation runs, when its capacity isn't × 1.
  "whatHelps.replicasSet": "Replicas set to {count} ({running} run in this simulation)",
  "whatHelps.queue": "Limited queue, {time} at most",
  // What each gives up.
  "whatHelps.timeoutGives":
    "Gives up on answers that are only slow. A component that is down refuses calls at once, so here there is little to cut short.",
  "whatHelps.retryGives": "Sends more requests to a component that may be struggling.",
  "whatHelps.repeatGives":
    "Sends more requests to a component that may be struggling. Takes for granted that they are safe to repeat: the same one can arrive twice.",
  "whatHelps.retryLimitGives": "Some requests are given up after fewer attempts.",
  "whatHelps.breakerGives": "Turns calls away for a while, also just after the component is back.",
  "whatHelps.fallbackGives": "Callers get a stand-in, such as an old or an empty answer, and not the real one.",
  "whatHelps.replicasGives": "More to run and pay for. This outage takes all replicas down together.",
  "whatHelps.queueGives": "Turns work away when the queue is full. That matters while the component is up.",
  // The same for a slowdown or a cut connection.
  "whatHelps.timeoutGivesUp": "Gives up on answers that are only slow.",
  "whatHelps.breakerGivesAfter": "Turns calls away for a while, also just after the trouble is over.",
  "whatHelps.replicasGivesSlow": "More to run and pay for. This slowdown slows all replicas.",
  "whatHelps.queueGivesSlow": "Turns work away when the queue is full.",
  // {names}: the components whose calls don't get the setting. {reason}: one of those below, as "set already".
  "whatHelps.left": "Not on the calls from {names}: {reason}",
  // One of {names} when one component makes several calls. {call}: its label, or what it asks for ("POST /orders").
  "whatHelps.callOf": "{name} ({call})",
  // Answers from a fallback in this run, by the callers that gave more of them with the change. {before}: how many those gave without it.
  "whatHelps.standIns":
    "{count, plural, one {# answer was a stand-in} other {# answers were stand-ins}}{before, plural, =0 {} other { (# before)}}",
  // {before}, {after}: one of the four below. In a right-to-left language the arrow points left.
  "whatHelps.back": "Back to normal: {before} → {after}",
  "whatHelps.backAtOnce": "at once",
  "whatHelps.backAfter": "after {time}",
  "whatHelps.backNot": "not within {time}",
  "whatHelps.backUnknown": "not clear",
  "whatHelps.met": "Expectation met with this change: {label}",
  // The lowest and the highest percentage of several runs. {low}, {high}: without the change. {lowAfter}, {highAfter}: with it.
  "whatHelps.runsBetween":
    "{runs, plural, one {# run} other {# runs}}: {low} to {high} without it, {lowAfter} to {highAfter} with it",
  "whatHelps.try": "Try it",
  "whatHelps.tryNamed": "Try it: {change}",
  "whatHelps.tryHint": "Changes the diagram, as one step you can undo",
  // After Try it. {change}: one of the titles above.
  "whatHelps.tried": "Changed: {change}",
  "whatHelps.refused":
    "Nothing was changed: this room doesn't take the edit. It may be full, or open only for viewing.",
  // Under "Not tried:". {reason}: one of those below the names.
  "whatHelps.skip": "{setting}: {reason}",
  "whatHelps.nameRetry": "Retries",
  "whatHelps.nameFallback": "Fallback",
  "whatHelps.nameReplicas": "Replicas",
  "whatHelps.skipSet": "set already",
  "whatHelps.skipSimulation": "this simulation sets its own",
  "whatHelps.skipModel": "this diagram uses an older simulation model without it",
  "whatHelps.skipUnsafe": "these requests aren't safe to repeat",
  "whatHelps.skipScales": "it adds replicas by itself",
  // No number of replicas the file can hold runs one more in this simulation.
  "whatHelps.skipMost": "no room for one more",
  // Why a call keeps its own, when only a limit on retries is tried.
  "whatHelps.skipBare": "no retries to limit",
  "whatHelps.about": "How to read this",
  "whatHelps.aboutNotAdvice":
    "These are measurements of this simulation, not advice. The order is always the same, and not a ranking. Whether a change is worth what it gives up is for you to decide.",
  "whatHelps.aboutOutage":
    "This is about a component that is down. Timeouts, more replicas and queue limits are for one that is slow or has too much to do, so they seldom show a difference here.",
  "whatHelps.aboutManyRuns":
    "The same {seconds, number} s of trouble are played up to {runs, number} times with each change, with different luck. A difference counts only when every run with the change lies beyond every run without it: by 2 percentage points of the traffic, or more where few messages pass, or by 1 second in getting back to normal. Everybody who waits for an answer and every place where traffic ends is compared too: less can arrive there though the percentage stays. As soon as a run rules a difference out, the rest aren't played. The numbers beside a change are the first run's.",
  // In place of the one about an outage, for a slowdown or a cut connection.
  "whatHelps.aboutNoTimes":
    "How long answers take isn't compared. Giving up sooner isn't an answer, and an answer can be late and still count as arrived.",
  "whatHelps.aboutAlone":
    "Each change is tried alone, with one value: on the component, or on every call to it that doesn't have the setting yet. Two together, or another value, can do something else.",
  // The same for a cut connection.
  "whatHelps.aboutAloneCut":
    "Each change is tried alone, with one value, on this one connection. Two together, or another value, can do something else.",
  // Drill sheet: a page to run one outage as an exercise. Its dialog:
  "drillSheet.title": "Drill sheet",
  "drillSheet.subtitle": "One outage to practise: what the simulation expects, and lines for what only you know",
  "drillSheet.playing": "Playing this outage once more, to see when things happen…",
  "drillSheet.ready": "The sheet is ready.",
  "drillSheet.outOfTime": "This outage took too long to play.",
  "drillSheet.changed":
    "The diagram has changed since this outage was played, and the sheet says so. For a new one, run What breaks first? again.",
  "drillSheet.preview": "Preview of the drill sheet",
  "drillSheet.copied": "Drill sheet copied as Markdown",
  "drillSheet.privacyNote": "The sheet is made on this device. Anyone you give it to can read everything in it.",
  "drillSheet.byHand":
    "Who, where, when and how are empty lines, as the diagram doesn't say. Fill them in on paper or in the Markdown.",
  // The sheet. {name}: a component, a boundary, or a connection ("Orders API → Payments").
  "drillSheet.downTitle": "Drill sheet: {name} down",
  "drillSheet.cutTitle": "Drill sheet: {name} cut",
  "drillSheet.private": "This diagram is private. Share this sheet only with people who may see it.",
  "drillSheet.disclaimer":
    "Everything measured here comes from a simulation of the diagram. The real system can behave differently.",
  "drillSheet.stale":
    "The diagram was changed after this outage was simulated, so these numbers may no longer match it.",
  // {seconds}: how long the outage lasts. {before} and {after}: seconds of the run before and after it.
  "drillSheet.simulated":
    "Simulated on {date}: {seconds} s of outage, {before} s into the run, and {after} s more to recover.",
  // What a screen reader says for an empty line to write on.
  "drillSheet.blank": "empty line to fill in",
  // Headings.
  "drillSheet.target": "What is taken down",
  "drillSheet.before": "Before you start",
  "drillSheet.steps": "Step by step",
  "drillSheet.expected": "What should happen, according to the simulation",
  "drillSheet.watch": "What to watch",
  "drillSheet.stop": "When to stop",
  "drillSheet.happened": "What really happened",
  "drillSheet.targetComponent": "“{name}”: all of it, at once.",
  "drillSheet.targetBoundary": "Everything in “{name}”, at once: {names}.",
  // When something in the boundary keeps going: {names} is everything that goes down, then everything that doesn't.
  "drillSheet.targetPart": "Not all of “{name}”, only this, at once: {names}.",
  "drillSheet.keeps": "Leave this running: {names}.",
  "drillSheet.targetConnection": "Only the connection {name}. Both ends keep running, and neither is told.",
  // Before you start: each is followed by an empty line.
  "drillSheet.where": "Where this drill runs (which environment)",
  "drillSheet.when": "Date and time",
  "drillSheet.who": "Who runs it",
  "drillSheet.stopper": "Who decides to stop",
  "drillSheet.tell": "Who has to know first, and how to reach them",
  "drillSheet.how": "How it is taken down there",
  "drillSheet.back": "How it is brought back, and how long that takes",
  // Step by step.
  "drillSheet.stepPlace": "Check that you are in the place written above.",
  "drillSheet.stepNormal": "Write down what is normal now, under “{section}”.",
  "drillSheet.stepDown": "Take down “{name}” there, the way written above.",
  // {title}: "What is taken down", which names it.
  "drillSheet.stepDownPart":
    "Take down only what is named at the top under “{title}”, all at once, the way written above. Leave the rest of “{name}” running.",
  "drillSheet.stepCut": "Cut {name} there, the way written above.",
  "drillSheet.stepCompare": "Compare with the simulation, and write down what you see.",
  "drillSheet.stepBack": "Bring it back when you have seen enough, or at once if something under “{section}” happens.",
  "drillSheet.stepEnd": "Wait until everything is back to normal, and tell the same people.",
  // Followed by an empty line: the time a step was done.
  "drillSheet.doneAt": "Done at",
  // Followed by an empty line, after "by the time you agree on here".
  "drillSheet.agreedTime": "Agreed time",
  // A column of times like "0.5 s", counted from the start of the outage.
  "drillSheet.fromStart": "From the start",
  // Columns. inDrill is over empty cells to write in.
  "drillSheet.inSimulation": "In the simulation",
  "drillSheet.inDrill": "In the drill",
  "drillSheet.longer":
    "Times are from the start of the outage. It lasted {seconds} s in the simulation. In a longer one, more can be lost and more can pile up.",
  "drillSheet.atDown": "“{name}” goes down",
  // {names}: what in the boundary keeps going.
  "drillSheet.atDownPart": "“{name}” goes down, except {names}",
  "drillSheet.atCut": "The connection {name} is cut",
  // {names}: components that lose messages, time out or answer from a fallback from that moment on.
  "drillSheet.atNoticed": "First trouble at {names}",
  // The last of these rows, when there are too many: {names} have trouble from that moment on or later.
  "drillSheet.atNoticedLater": "From here on, trouble also at {names}",
  "drillSheet.atMost":
    "{count, plural, one {Most waiting at {name}: # message} other {Most waiting at {name}: # messages}}",
  "drillSheet.atBack": "It comes back",
  "drillSheet.atBackNormal": "It comes back, and everything is back to normal at once",
  "drillSheet.atNormal": "Everything is back to normal",
  "drillSheet.atEnd": "The simulation ends. Not back to normal in the time simulated",
  "drillSheet.atEndUnknown": "The simulation ends. It can't tell when everything is back to normal",
  // What to watch: the first column, then what the simulation had.
  // {share}: a percentage, or words such as "under 1%".
  "drillSheet.shareOfNormal": "{share} of what normally arrives",
  "drillSheet.lost": "Messages lost",
  // In the place of drillSheet.lost, as whatBreaks.attemptsFailed is of whatBreaks.lost.
  "drillSheet.attemptsFailed": "Attempts that failed",
  // {count}: messages over the {usual} that are lost, set aside or turned away in the same run with nothing down.
  "drillSheet.moreThanUsual": "{count} more than the usual {usual}",
  "drillSheet.noMoreThanUsual": "no more than the usual {usual}",
  "drillSheet.deadLettered": "Messages set aside in a dead-letter queue",
  "drillSheet.refused": "Messages turned away by a limit",
  "drillSheet.onTheWay": "Messages still on their way at the end",
  "drillSheet.noticed": "Who has trouble",
  "drillSheet.nobody": "Nobody else",
  // In a list of names: {count} of the {total} components that are called {name}.
  "drillSheet.someNamed": "{count, number} of the {total, number} called “{name}”",
  "drillSheet.fallback": "Who answers from a fallback",
  "drillSheet.waiting": "Messages waiting at {name}",
  // {most}, {usual}: numbers of messages.
  "drillSheet.waitingUpTo": "up to {most}, normally up to {usual}",
  "drillSheet.waitingUpToNone": "up to {most}, normally none",
  "drillSheet.waitingLeft": "still more than usual at the end",
  "drillSheet.answers": "95 of 100 answers to {name} take at most",
  "drillSheet.answersTook": "{before} ms before, {during} ms in the outage",
  "drillSheet.answersFaster": "Faster isn't better here: an error comes back sooner than an answer.",
  "drillSheet.expectation": "Expectation: {label}",
  "drillSheet.notMet": "no longer met",
  "drillSheet.losesAnyway": "This traffic loses messages even with nothing down. The numbers here are on top of that.",
  "drillSheet.scaled":
    "{count, plural, one {The counts are exact: each message was played.} other {The counts are rough: the simulation played one message for every #.}}",
  // When to stop: the sentence before each list, then its lines.
  "drillSheet.stopNow": "Bring it back at once if it gets worse than in the simulation:",
  "drillSheet.stopShare": "More than {percent} of the traffic that normally arrives doesn't.",
  "drillSheet.stopAnyShare": "Less arrives than normally. In the simulation, all that normally arrives did in the end.",
  "drillSheet.stopAnyLost": "More messages are lost than normally. In the simulation no more were.",
  "drillSheet.stopOthers": "Anything other than {names} has more trouble than normally.",
  // {list}: the row of that table which names them all.
  "drillSheet.stopOthersListed":
    "Something that isn't named beside “{list}”, under “{section}”, has more trouble than normally.",
  "drillSheet.stopAnybody": "Anything else has more trouble than normally. In the simulation nothing did.",
  "drillSheet.ownLimit": "Our own limit",
  "drillSheet.afterwards": "Once it is back, get help if:",
  "drillSheet.slowRecovery": "Recovery takes much longer than the simulation's {seconds} s.",
  "drillSheet.slowRecoveryAtOnce": "It isn't back to normal soon. In the simulation it was at once.",
  "drillSheet.unknownRecovery":
    "It isn't back to normal by the time you agree on here. The simulation can't tell how long that takes.",
  "drillSheet.noRecovery":
    "It isn't back to normal by the time you agree on here. The simulation wasn't either, {seconds} s after the outage.",
  "drillSheet.keepsGrowing": "What waits at {name} keeps growing.",
  "drillSheet.whomToCall": "Whom to call",
  "drillSheet.notSafe": "These compare with the simulation. Only you can say what is safe for the real system.",
  // What really happened: each is followed by empty lines.
  "drillSheet.asExpected": "As expected",
  "drillSheet.different": "Different from the simulation",
  "drillSheet.toChange": "What to change, and who does it",
  // Explains two rows of What to watch.
  "drillSheet.aboutWords":
    "Arrived means stored, answered, or handled at the last stop. Trouble means losing, giving up on or turning away more than usual, or using a fallback. What goes wrong at something that is down is the trouble of whoever sent it.",
  "drillSheet.aboutDown":
    "The simulated outage is sudden and complete, and it ends at once. A real failure can be slow or partial.",
  "drillSheet.aboutCut":
    "The simulated cut is sudden and complete, in both directions, and it ends at once. A real one can be slow or partial.",
  "resilienceChecks.why":
    "Retries add load when a dependency is struggling. Bound repeated work and keep it safe to repeat.",
  "resilienceChecks.shortCircuitedMetric": "Calls failed fast by the breaker",
  "resilienceChecks.shedMetric": "Requests shed",
  "resilienceChecks.backoffTitle": "Retries to {callee} need jittered backoff.",
  "resilienceChecks.backoffMessage":
    "{caller} retries in step with every other caller: waves of retries reach {callee} together.",
  "resilienceChecks.budgetTitle": "No retry budget on the call to {callee}.",
  "resilienceChecks.budgetMessage":
    "If {callee} slows down, {attempts} attempts per request multiply its load by {attempts}.",
  "resilienceChecks.idempotencyTitle": "Retries to {callee} may repeat a {method}.",
  "resilienceChecks.sideEffect": "side effect",
  "resilienceChecks.idempotencyMessage": "A timed-out request may have succeeded; repeating it can charge twice.",
  "resilienceChecks.layersTitle": "Retries multiply across {layers, plural, one {# layer} other {# layers}}.",
  "resilienceChecks.layersMessage": "{path}: up to {amplification}× the load on {callee}.",
  "resilienceChecks.layersCappedMessage": "{path}: at least {amplification}× the load on {callee}.",
  "resilienceChecks.breakerTitle": "No circuit breaker on the call to {callee}.",
  "resilienceChecks.breakerMessage": "If {callee} keeps failing, every caller keeps trying it.",
  "resilienceChecks.queueTitle": "{callee} queues without limit.",
  "resilienceChecks.queueMessage":
    "Under overload, requests wait longer than {caller}'s {seconds} s timeout, and {callee} works on requests nobody is waiting for.",
  "resilienceChecks.stormTitle": "A slowdown at {callee} would become a retry storm.",
  "resilienceChecks.stormMessage":
    "In a 5 s slowdown (×5), retries keep {callee} overloaded {seconds} s after it recovers.",
  "resilienceChecks.atLeast": "at least {seconds}",
  "resilienceChecks.evidence":
    "The replayed change recovers in {seconds} s; successful work after clearing rises from {before} to {after}.",
  "resilienceChecks.unproven": "No fix was proven within the replay budget.",
  "resilienceChecks.jitterFix": "Use jittered backoff (100 ms ×2, up to 2 s, full jitter)",
  "resilienceChecks.budgetFix": "Add a 20% retry budget",
  "resilienceChecks.throttledFix": "Retry only throttled responses",
  "resilienceChecks.idempotentFix": "It's idempotent (it has an idempotency key)",
  "resilienceChecks.breakerFix": "Add a circuit breaker (50% over 10 s, open 5 s)",
  "resilienceChecks.queueFix": "Shed requests that wait over {ms} ms",
  "resilienceChecks.outerFix": "Retry only at {name}",
  "resilienceChecks.provenFix": "Apply proven recovery policy",
  "resilienceChecks.jitterChange": "Uses 100 ms exponential backoff, capped at 2 s, with full jitter.",
  "resilienceChecks.budgetChange": "Uses jittered backoff and a 20% retry budget (at least 10 retries/s).",
  "resilienceChecks.breakerChange":
    "Uses jittered backoff, a 20% retry budget and a circuit breaker (50% over 10 s, open 5 s).",
  "resilienceChecks.sheddingChange":
    "Uses jittered backoff, a 20% retry budget, a circuit breaker and a deadline-based queue limit.",
  "resilienceChecks.attemptsChange":
    "Uses jittered backoff, a 20% retry budget, a circuit breaker, any proposed queue limit and at most 2 attempts.",
  "resilienceChecks.notChecked":
    "{count, plural, one {# retried call not checked for retry storms} other {# retried calls not checked for retry storms}}",
  "resilienceChecks.backoffName": "Retries need jittered backoff",
  "resilienceChecks.backoffAbout":
    "Retries without backoff or jitter arrive in waves. Checks active Requests on p3-w2.",
  "resilienceChecks.budgetName": "Retries need a budget",
  "resilienceChecks.budgetAbout":
    "A retry budget limits added load when a dependency fails. Checks active Requests on p3-w2.",
  "resilienceChecks.idempotencyName": "Retries may repeat a side effect",
  "resilienceChecks.idempotencyAbout":
    "A timed-out request may have succeeded. Checks explicit idempotency and the request route method.",
  "resilienceChecks.layersName": "Retries multiply across layers",
  "resilienceChecks.layersAbout":
    "Attempts multiply down a Request chain. Warns above ten attempts at the innermost dependency.",
  "resilienceChecks.breakerName": "Failing dependencies need a circuit breaker",
  "resilienceChecks.breakerAbout":
    "A breaker fails calls fast while a dependency keeps failing. Checks retried external, model and failure-prone calls.",
  "resilienceChecks.queueName": "Queues can outlive the caller",
  "resilienceChecks.queueAbout":
    "At configured rates an overloaded processor can queue work past its caller's deadline. Suggests a wait and queue limit.",
  "resilienceChecks.stormName": "A slowdown could become a retry storm",
  "resilienceChecks.stormAbout":
    "Probes up to three retried Requests at configured rates: slow the callee fivefold at 5 s, clear at 10 s, replay to 30 s. Offers only the first cumulative fix proven to recover.",
  // Building blocks: tutorial batch 04.
  "tutorials.apiGateway.title": "Route a mobile app through a gateway",
  "tutorials.apiGateway.runName": "Gateway traffic",
  "tutorials.apiGateway.ordersName": "Orders",
  "tutorials.apiGateway.usersName": "Users",
  "tutorials.apiGateway.addAppTitle": "Add the mobile app",
  "tutorials.apiGateway.addAppGoal": "Click Add, then search for {query} and choose Mobile App.",
  "tutorials.apiGateway.addAppDone": "A mobile app is a source of requests in Live.",
  "tutorials.apiGateway.addGwTitle": "Add a gateway",
  "tutorials.apiGateway.addGwGoal": "Select the app, click its +, then pick Kong Gateway and press Enter.",
  "tutorials.apiGateway.addGwDone": "The gateway is the app’s single entry point.",
  "tutorials.apiGateway.addOrdersTitle": "Add Orders",
  "tutorials.apiGateway.addOrdersGoal":
    "Select the gateway, click its +, pick Service, name it {name} and press Enter.",
  "tutorials.apiGateway.addOrdersDone": "Orders is connected behind the gateway.",
  "tutorials.apiGateway.addUsersTitle": "Add Users",
  "tutorials.apiGateway.addUsersDone": "Both services share the gateway as their entry point.",
  "tutorials.apiGateway.liveTitle": "Go Live",
  "tutorials.apiGateway.liveGoal":
    "Click Live, choose Gateway traffic in Simulations, then turn on Continuous traffic under More (⋯).",
  "tutorials.apiGateway.liveDone": "The saved simulation uses a fixed seed and the app’s traffic rate.",
  "tutorials.apiGateway.watchTitle": "Watch both services",
  "tutorials.apiGateway.watchGoal": "Watch until Orders and Users have each processed at least 5 requests.",
  "tutorials.apiGateway.watchDone": "The gateway distributes requests across the two services.",
  "tutorials.apiGateway.example": "Open the API route-table example",
  "tutorials.kafkaTopic.title": "Every consumer group gets every message",
  "tutorials.kafkaTopic.runName": "Topic traffic",
  "tutorials.kafkaTopic.appName": "Shop app",
  "tutorials.kafkaTopic.producerName": "Order service",
  "tutorials.kafkaTopic.billingName": "Billing",
  "tutorials.kafkaTopic.emailName": "Email",
  "tutorials.kafkaTopic.addTopicTitle": "Add a Kafka topic",
  "tutorials.kafkaTopic.addTopicGoal": "Select Order service, click its +, pick Kafka Topic and press Enter.",
  "tutorials.kafkaTopic.addTopicDone":
    "The app sends requests to Order service, which publishes messages to the topic.",
  "tutorials.kafkaTopic.billingTitle": "Add Billing",
  "tutorials.kafkaTopic.billingGoal": "Select the topic, click its +, pick Service, name it {name} and press Enter.",
  "tutorials.kafkaTopic.billingDone": "The first consumer has its own consumer group by default.",
  "tutorials.kafkaTopic.emailTitle": "Add Email",
  "tutorials.kafkaTopic.emailGoal":
    "Select the topic again, click its +, pick Service, name it {name} and press Enter.",
  "tutorials.kafkaTopic.emailDone": "Email has a separate consumer group, so it gets its own copy.",
  "tutorials.kafkaTopic.liveTitle": "Go Live",
  "tutorials.kafkaTopic.liveGoal":
    "Click Live, choose Topic traffic in Simulations, then turn on Continuous traffic under More (⋯).",
  "tutorials.kafkaTopic.liveDone": "The saved simulation keeps the same seed on every run.",
  "tutorials.kafkaTopic.watchTitle": "Watch both groups",
  "tutorials.kafkaTopic.watchDone": "Every consumer group gets every message; workers within one group share its copy.",
  "tutorials.kafkaTopic.example": "Open the Kafka order pipeline",
  "tutorials.queueWorkers.title": "A queue shares the work",
  "tutorials.queueWorkers.runName": "Queue traffic",
  "tutorials.queueWorkers.producerName": "Job producer",
  "tutorials.queueWorkers.queueName": "Jobs",
  "tutorials.queueWorkers.workerName": "First worker",
  "tutorials.queueWorkers.addWorkerTitle": "Add a second worker",
  "tutorials.queueWorkers.addWorkerGoal": "Select Jobs, click its +, pick Service and press Enter.",
  "tutorials.queueWorkers.addWorkerDone": "Both workers now compete for messages from the same queue.",
  "tutorials.queueWorkers.liveTitle": "Go Live",
  "tutorials.queueWorkers.liveGoal":
    "Click Live, choose Queue traffic in Simulations, then turn on Continuous traffic under More (⋯).",
  "tutorials.queueWorkers.liveDone": "Jobs sends each message to one of its workers.",
  "tutorials.queueWorkers.watchTitle": "Count the shared work",
  "tutorials.queueWorkers.watchDone":
    "Each message goes to one worker: the workers’ processed counts add up to the queue’s deliveries.",
  "tutorials.cacheAside.title": "A cache in front of a database",
  "tutorials.cacheAside.runName": "Cache traffic",
  "tutorials.cacheAside.appName": "Shop app",
  "tutorials.cacheAside.apiName": "API",
  "tutorials.cacheAside.dbName": "PostgreSQL",
  "tutorials.cacheAside.addRedisTitle": "Add Redis",
  "tutorials.cacheAside.addRedisGoal": "Select API, click its +, pick Redis Cache and press Enter.",
  "tutorials.cacheAside.addRedisDone": "The API now has a connection to Redis as well as PostgreSQL.",
  "tutorials.cacheAside.liveTitle": "Go Live",
  "tutorials.cacheAside.liveGoal":
    "Click Live, choose Cache traffic in Simulations, then turn on Continuous traffic under More (⋯).",
  "tutorials.cacheAside.liveDone": "The fixed seed makes the message-share comparison repeatable.",
  "tutorials.cacheAside.watchTitle": "Compare the stores",
  "tutorials.cacheAside.watchGoal":
    "Watch until Redis has processed at least 10 requests and PostgreSQL has processed fewer than Redis.",
  "tutorials.cacheAside.watchDone":
    "The cache is not simulated as hits and misses; the message shares stand in for the hit ratio.",
  "tutorials.loadBalancer.title": "Three replicas behind a load balancer",
  "tutorials.loadBalancer.runName": "Replica traffic",
  "tutorials.loadBalancer.appName": "Shop app",
  "tutorials.loadBalancer.lbName": "Load balancer",
  "tutorials.loadBalancer.serviceName": "Order service",
  "tutorials.loadBalancer.replicasTitle": "Set three replicas",
  "tutorials.loadBalancer.replicasGoal":
    "Select Order service, open Simulation in the inspector and set Replicas to 3.",
  "tutorials.loadBalancer.replicasDone": "One service node can represent three replicas behind a load balancer.",
  "tutorials.loadBalancer.liveTitle": "Go Live",
  "tutorials.loadBalancer.liveGoal":
    "Click Live, choose Replica traffic in Simulations, then turn on Continuous traffic under More (⋯).",
  "tutorials.loadBalancer.liveDone": "The load balancer sends requests to the replicated service.",
  "tutorials.loadBalancer.faultTitle": "Remove one replica",
  "tutorials.loadBalancer.faultDone":
    "Take down stops the whole node; lowering Replicas stands in for losing one instance.",
  "tutorials.loadBalancer.watchTitle": "Watch it keep working",
  "tutorials.loadBalancer.watchGoal": "Watch Order service process at least 10 more requests with two replicas.",
  "tutorials.loadBalancer.watchDone": "The remaining replicas continue processing requests after capacity is reduced.",
  "tutorials.apiGateway.addHint":
    "If the + is outside the canvas, click Fit view (Shift+1), then click the selected node’s +.",
  "tutorials.kafkaTopic.addHint":
    "If the + is outside the canvas, click Fit view (Shift+1), then click the selected node’s +.",
  "tutorials.queueWorkers.addHint":
    "If the + is outside the canvas, click Fit view (Shift+1), then click the selected node’s +.",
  "tutorials.cacheAside.addHint":
    "If the + is outside the canvas, click Fit view (Shift+1), then click the selected node’s +.",
  "tutorials.whereTimeGoes.title": "Where the time goes",
  "tutorials.whereTimeGoes.runTitle": "Run Slow Billing drill",
  "tutorials.whereTimeGoes.p95Title": "Read Billing p95",
  "tutorials.whereTimeGoes.compareTitle": "Compare waiting and working",
  "tutorials.whereTimeGoes.compareGoal":
    "Keep Billing’s readout open after it is restored. Watch the backlog clear before examining its latency breakdown.",
  "tutorials.whereTimeGoes.breakdownTitle": "Read the Latency breakdown",
  "tutorials.whereTimeGoes.compareDone":
    "Restored work is fast again, but requests still spend more time waiting in the backlog.",
  "tutorials.threadsBlock.title": "A blocking call holds threads",
  "tutorials.threadsBlock.runTitle": "Run the blocking call",
  "tutorials.threadsBlock.runGoal": "Go Live, then pick Threads held: CPU says all is well in Simulations.",
  "tutorials.threadsBlock.runDone": "The caller holds threads while the partner replies, even when CPU use is low.",
  "tutorials.threadsBlock.waitTitle": "Watch waiting threads",
  "tutorials.threadsBlock.waitGoal": "Hover Decision service and watch its waiting threads rise above zero.",
  "tutorials.threadsBlock.waitDone": "A waiting thread cannot start another piece of work.",
  "tutorials.threadsBlock.freeTitle": "Free the thread",
  "tutorials.threadsBlock.rerunTitle": "Run Free the thread while waiting",
  "tutorials.threadsBlock.rerunDone": "The same seeded comparison runs with off-thread waiting.",
  "tutorials.threadsBlock.resultTitle": "Watch work without waiting threads",
  "tutorials.threadsBlock.resultGoal":
    "Hover Decision service. Watch completions rise while waiting threads stay at zero.",
  "tutorials.timeoutsPools.title": "Timeouts and connection pools",
  "tutorials.timeoutsPools.runTitle": "Run No timeouts",
  "tutorials.timeoutsPools.runGoal":
    "Go Live, then pick No timeouts in Simulations. Watch Checkout fill with waiting calls.",
  "tutorials.timeoutsPools.runDone": "A slow payment provider can hold Checkout’s threads and delay unrelated work.",
  "tutorials.timeoutsPools.timeoutGoal":
    "Click Live to return to editing. Double-click the Request from Checkout to Payment provider. In Simulation, set Timeout to 600 ms.",
  "tutorials.timeoutsPools.timeoutDone":
    "A 600 ms timeout releases the caller’s wait even if the provider replies later.",
  "tutorials.timeoutsPools.timeoutRunTitle": "Run A 600 ms timeout",
  "tutorials.timeoutsPools.poolGoal":
    "Click Live to return to editing. In the Request’s Simulation settings, open Pool & reply handling and set Connection pool to 40.",
  "tutorials.timeoutsPools.poolDone":
    "The pool caps connections to this provider independently of Checkout’s thread count.",
  "tutorials.timeoutsPools.poolRunTitle": "Run the pool comparison",
  "tutorials.autoscaling.title": "Scale on busy threads",
  "tutorials.autoscaling.runTitle": "Run the busy-thread comparison",
  "tutorials.autoscaling.runGoal": "Go Live, then pick Scale on busy threads in Simulations.",
  "tutorials.autoscaling.runDone": "This run scales on busy threads, including threads held by waiting calls.",
  "tutorials.autoscaling.scaleTitle": "Choose Busy threads",
  "tutorials.autoscaling.growTitle": "Watch replicas grow",
  "tutorials.scaleToZero.title": "Scale to zero",
  "tutorials.scaleToZero.runTitle": "Run Quiet Sunday",
  "tutorials.scaleToZero.runGoal": "Go Live, then pick A quiet Sunday in Simulations.",
  "tutorials.scaleToZero.runDone": "The quiet run starts without a running instance.",
  "tutorials.scaleToZero.zeroTitle": "Read zero replicas",
  "tutorials.scaleToZero.zeroGoal": "Hover the timetable API and read its zero replicas before traffic arrives.",
  "tutorials.scaleToZero.zeroDone": "Zero replicas means no instance is ready to serve the next request.",
  "tutorials.scaleToZero.rushTitle": "Run Morning rush",
  "tutorials.scaleToZero.rushGoal": "Pick Overnight, then the morning rush in Simulations.",
  "tutorials.scaleToZero.rushDone": "The rush introduces demand after the API has been idle.",
  "tutorials.backlogLag.title": "Backlog and lag",
  "tutorials.backlogLag.summary":
    "Watch an unread queue build a backlog, then add a consumer from the Trouble callout.",
  "tutorials.backlogLag.producer": "Job producer",
  "tutorials.backlogLag.queue": "Jobs",
  "tutorials.backlogLag.runName": "Queue practice",
  "tutorials.backlogLag.liveTitle": "Start continuous traffic",
  "tutorials.backlogLag.liveGoal": "Go Live, pick Queue practice, then turn on Continuous traffic in More.",
  "tutorials.backlogLag.liveDone": "The saved seed makes the producer repeatable; the queue has no reader yet.",
  "tutorials.backlogLag.backlogTitle": "Watch backlog reach 50",
  "tutorials.backlogLag.backlogGoal": "Hover Jobs and watch its backlog reach at least 50 messages.",
  "tutorials.backlogLag.backlogDone": "Backlog grows while the queue has no consumer.",
  "tutorials.ratesAndInputs.clientName": "Client",
  "tutorials.ratesAndInputs.serviceName": "Service",
  "tutorials.ratesAndInputs.runName": "Practice traffic",
  "tutorials.ratesAndInputs.rateGoal": "Select Client, open Simulation in Properties and set Rate to 6. Press Enter.",
  "tutorials.ratesAndInputs.rateTitle": "Set the Rate",
  "tutorials.ratesAndInputs.rateDone": "Rate is the number of requests the client sends each second.",
  "tutorials.ratesAndInputs.liveTitle": "Run practice traffic",
  "tutorials.ratesAndInputs.inputsGoal": "Click Inputs in the Live bar.",
  "tutorials.ratesAndInputs.inputsTitle": "Open Inputs",
  "tutorials.ratesAndInputs.inputsDone":
    "Inputs lets you try traffic and capacity changes without editing the diagram.",
  "tutorials.ratesAndInputs.trafficGoal": "Set Traffic × to 3 in Inputs. Use the slider’s arrow keys for each choice.",
  "tutorials.ratesAndInputs.trafficTitle": "Multiply the traffic",
  "tutorials.ratesAndInputs.trafficDone": "Traffic × 3 multiplies the client’s six requests per second to eighteen.",
  "tutorials.ratesAndInputs.watchTitle": "Watch processed requests",
  "tutorials.ratesAndInputs.watchDone": "Processed counts work completed by the service.",
  "tutorials.ratesAndInputs.title": "Rates and Inputs",
  "tutorials.readANode.liveGoal": "Click Live, then pick Black Friday: 2,000 orders/s in the Simulations picker.",
  "tutorials.readANode.liveTitle": "Run the saved simulation",
  "tutorials.readANode.liveDone": "A saved simulation gives this run repeatable traffic and a seed.",
  "tutorials.readANode.readoutTitle": "Read the node",
  "tutorials.readANode.eventsTitle": "Open the event log",
  "tutorials.readANode.title": "Read a node",
  "tutorials.capacity.liveGoal": "Click Live, then pick Three times the orders in the Simulations picker.",
  "tutorials.capacity.liveTitle": "Run the saved simulation",
  "tutorials.capacity.liveDone": "A saved simulation gives this run repeatable traffic and a seed.",
  "tutorials.capacity.overlayGoal": "Open View, then click Show capacity.",
  "tutorials.capacity.overlayTitle": "Show capacity",
  "tutorials.capacity.backlogGoal": "Hover Payment jobs and watch a backlog form.",
  "tutorials.capacity.backlogTitle": "See the backlog",
  "tutorials.capacity.backlogDone": "Work queues when traffic exceeds the payment worker’s capacity.",
  "tutorials.capacity.fixTitle": "Apply the fix",
  "tutorials.capacity.drainGoal": "Hover Payment jobs and watch its backlog drain to zero.",
  "tutorials.capacity.drainTitle": "Watch the backlog fall",
  "tutorials.capacity.drainDone": "With enough capacity, the waiting work can catch up.",
  "tutorials.capacity.title": "Capacity",
  "tutorials.traceSlowmo.liveGoal": "Click Live, then pick Black Friday: 2,000 orders/s in the Simulations picker.",
  "tutorials.traceSlowmo.liveTitle": "Run the saved simulation",
  "tutorials.traceSlowmo.liveDone": "A saved simulation gives this run repeatable traffic and a seed.",
  "tutorials.traceSlowmo.slowmoGoalV2":
    "Pause Live and restart the saved run. Right-click Storefront and pick Watch one message in slow motion; its look-ahead records the journey while Live stays held.",
  "tutorials.traceSlowmo.slowmoTitle": "Watch one message",
  "tutorials.traceSlowmo.finishedTitle": "Finish the journey",
  "tutorials.traceSlowmo.finishedDone": "A finished journey shows the complete path that message took.",
  "tutorials.traceSlowmo.title": "Trace in slow motion",
  "tutorials.savedSimulations.liveGoal": "Click Live, then pick Narrated retries in the Simulations picker.",
  "tutorials.savedSimulations.liveTitle": "Run the saved simulation",
  "tutorials.savedSimulations.liveDone": "A saved simulation gives this run repeatable traffic and a seed.",
  "tutorials.savedSimulations.waitingGoal": "Read the narration note when the simulation pauses.",
  "tutorials.savedSimulations.waitingTitle": "Read the paused note",
  "tutorials.savedSimulations.waitingDone": "A pausing note holds the simulation while you read.",
  "tutorials.savedSimulations.continueGoal": "Click Continue on the narration note.",
  "tutorials.savedSimulations.continueTitle": "Continue the run",
  "tutorials.savedSimulations.continueDone": "Continue resumes the same saved run from its paused note.",
  "tutorials.savedSimulations.expectationTitle": "Read an expectation",
  "tutorials.savedSimulations.title": "Saved simulations",
  "tutorials.faults.liveGoal": "Click Live, then pick Zone outage: health checks in the Simulations picker.",
  "tutorials.faults.liveTitle": "Run the saved simulation",
  "tutorials.faults.liveDone": "A saved simulation gives this run repeatable traffic and a seed.",
  "tutorials.faults.downGoal": "Right-click Checkout API a, open Fault and pick Take down.",
  "tutorials.faults.downTitle": "Take down a node",
  "tutorials.faults.downDone": "Take down makes the node unavailable during this run.",
  "tutorials.faults.restoreGoal": "Right-click Checkout API a, open Fault and pick Restore.",
  "tutorials.faults.restoreTitle": "Restore the node",
  "tutorials.faults.restoreDone": "Restore clears the node’s outage without editing the diagram.",
  "tutorials.faults.title": "Try a Fault",
  "tutorials.authorADrill.clientName": "Client",
  "tutorials.authorADrill.serviceName": "Service",
  "tutorials.authorADrill.dbName": "Database",
  "tutorials.authorADrill.runName": "Practice traffic",
  "tutorials.authorADrill.liveGoal": "Click Live, pick Practice traffic, then turn on Continuous traffic in More.",
  "tutorials.authorADrill.liveTitle": "Run practice traffic",
  "tutorials.authorADrill.liveDone": "A saved seed makes this practice run repeatable.",
  "tutorials.authorADrill.openGoal": "Open More in the Live bar, then click Simulations….",
  "tutorials.authorADrill.openTitle": "Open Simulations",
  "tutorials.authorADrill.openDone": "Simulations stores scripted runs with traffic, faults and expectations.",
  "tutorials.authorADrill.drillName": "Practice Drill",
  "tutorials.authorADrill.saveTitle": "Save a fault step",
  "tutorials.authorADrill.runTitle": "Run your Drill",
  "tutorials.authorADrill.title": "Author a Drill",
  "tutorials.retryStorm.title": "A retry storm",
  "tutorials.retryStorm.summary": "See how three quick attempts keep a healthy service overloaded.",
  "tutorials.retryStorm.runTitle": "Run three quick retries",
  "tutorials.retryStorm.runGoal": "Watch Three quick retries in the Simulations picker.",
  "tutorials.retryStorm.runDone": "This saved run repeats the same slowdown with the same seed.",
  "tutorials.retryStorm.waitTitle": "Watch work waiting",
  "tutorials.retryStorm.waitDone":
    "Non-blocking calls free Checkout’s threads while it waits; a timeout still leaves the callee’s work running.",
  "tutorials.retryStorm.failedTitle": "Watch failed attempts",
  "tutorials.retryStorm.failedGoal": "Hover Payments and watch Failed rise during the brief Fault.",
  "tutorials.retryStorm.failedDone":
    "Failed counts attempts at the callee, so retrying can count the same request again.",
  "tutorials.retryStorm.expectTitle": "Read the backlog expectation",
  "tutorials.retryStorm.expectGoal": "Watch the backlog expectation at the end. Pick 8× in Speed to play faster.",
  "tutorials.retryStorm.expectDone": "The backlog expectation fails even after the slowdown has cleared.",
  "tutorials.backoffBudget.title": "Backoff and a retry budget",
  "tutorials.backoffBudget.backoffTitle": "Wait before retrying",
  "tutorials.backoffBudget.backoffGoal":
    "Select the Payments connection, open Simulation and Retry timing, and set Wait before retrying to 100 ms.",
  "tutorials.backoffBudget.backoffDone": "Backoff spaces attempts instead of sending them all at once.",
  "tutorials.backoffBudget.budgetTitle": "Cap extra attempts",
  "tutorials.backoffBudget.budgetGoal": "Open Retry budget and turn Retry budget on at 20%.",
  "tutorials.backoffBudget.budgetDone": "A retry budget caps extra calls rather than retrying every failed request.",
  "tutorials.backoffBudget.jitterTitle": "Run jittered backoff",
  "tutorials.backoffBudget.jitterDone":
    "This run supplies exponential backoff and full jitter, without a retry budget.",
  "tutorials.backoffBudget.jitterExpectTitle": "See what jitter leaves behind",
  "tutorials.backoffBudget.jitterExpectDone": "Jitter spreads retries, but the backlog expectation still fails.",
  "tutorials.backoffBudget.runBudgetTitle": "Run the retry budget",
  "tutorials.backoffBudget.runBudgetGoal": "Pick A retry budget in Simulations.",
  "tutorials.backoffBudget.runBudgetDone": "This run uses the same seed and slowdown with a 20% retry budget.",
  "tutorials.backoffBudget.compareTitle": "Compare the expectations",
  "tutorials.backoffBudget.compareDone":
    "With the budget, the queue drains and goodput recovers: both expectations pass.",
  "tutorials.circuitBreaker.title": "A circuit breaker",
  "tutorials.circuitBreaker.enableTitle": "Turn the breaker on",
  "tutorials.circuitBreaker.enableGoal":
    "Select the Payments connection, open Simulation, and pick On for Circuit breaker.",
  "tutorials.circuitBreaker.enableDone": "The breaker belongs to the caller’s connection to its dependency.",
  "tutorials.circuitBreaker.runTitle": "Run the breaker simulation",
  "tutorials.circuitBreaker.runGoal": "Go Live and pick A circuit breaker in Simulations.",
  "tutorials.circuitBreaker.runDone": "The saved run slows Payments, then restores it with the same seed each time.",
  "tutorials.circuitBreaker.openTitle": "Watch the breaker open",
  "tutorials.circuitBreaker.openDone": "An open breaker fails calls fast so abandoned work can drain.",
  "tutorials.circuitBreaker.testingTitle": "Watch it test recovery",
  "tutorials.circuitBreaker.testingDone":
    "Testing admits a few calls before deciding whether the callee has recovered.",
  "tutorials.circuitBreaker.closedTitle": "Watch it close again",
  "tutorials.circuitBreaker.closedDone": "Successful test calls close the breaker and ordinary traffic resumes.",
  "tutorials.rateLimit.quotaTitle": "Set a 10-per-second quota",
  "tutorials.rateLimit.quotaGoal": "Double-click Rate Limiter, open Simulation and set Rate limit to 10 requests/s.",
  "tutorials.rateLimit.quotaDone": "The quota now admits 10 requests per second from the 20-per-second partner.",
  "tutorials.backlogLag.addTitle": "Add a consumer",
  "tutorials.backlogLag.addGoal": "Wait for the Trouble callout, then click Add a consumer.",
  "tutorials.backlogLag.addDoneV2":
    "The queue now has a connected consumer. It can work through what waits and what still arrives.",
  "tutorials.backlogLag.progressTitle": "Watch the consumer keep up",
  "tutorials.backlogLag.progressGoalV2":
    "Hover the new consumer and wait until its Processed is at least 50 and the queue’s backlog is 10 or less.",
  "tutorials.backlogLag.progressDoneV2":
    "The consumer works faster than jobs arrive, so the backlog stays small. Live goes on when a queue gets its first consumer, and keeps its counters. When it has to start again instead, it says so.",
  "tutorials.sharedApiQuotas.title": "Shared API quotas",
  "tutorials.sharedApiQuotas.summary": "Compare a shared token budget with an independent payment rate limit.",
  "tutorials.sharedApiQuotas.runTitle": "Run the launch burst",
  "tutorials.sharedApiQuotas.runGoal": "Go Live and pick Assistant launch burst in Simulations.",
  "tutorials.sharedApiQuotas.sharedTitle": "Read the shared refusals",
  "tutorials.sharedApiQuotas.sharedGoal": "Hover Answer model and watch Rejected rise above zero.",
  "tutorials.sharedApiQuotas.sharedDone":
    "Answer and review share 6,000 tokens per minute; two boxes do not double the budget.",
  "tutorials.sharedApiQuotas.localTitle": "Read the payment refusals",
  "tutorials.sharedApiQuotas.localGoal": "Hover Payment API and watch Rejected rise above zero.",
  "tutorials.sharedApiQuotas.localDone": "The payment API has a separate five-request/second quota.",
  "tutorials.sharedApiQuotas.smallTitle": "Try a smaller batch",
  "tutorials.sharedApiQuotas.smallGoal": "Pick A small batch fits in Simulations.",
  "tutorials.sharedApiQuotas.smallDone": "Four questions and three payments fit their respective budgets.",
  "tutorials.sharedApiQuotas.servedTitle": "Watch the batch finish",
  "tutorials.sharedApiQuotas.servedGoal": "Hover Answer model and wait for Processed to reach 4 with Rejected at zero.",
  "tutorials.sharedApiQuotas.servedDone":
    "The smaller batch completes within both the shared token and local request budgets.",
  "tutorials.rateLimit.title": "A rate limit",
  "tutorials.rateLimit.summary": "Send 20 requests per second through a 10-per-second quota and watch refusals.",
  "tutorials.rateLimit.partnerName": "Partner client",
  "tutorials.rateLimit.limiterName": "Rate Limiter",
  "tutorials.rateLimit.apiName": "API",
  "tutorials.rateLimit.runName": "Partner traffic",
  "tutorials.rateLimit.runTitle": "Send partner traffic",
  "tutorials.rateLimit.runGoal": "Go Live and pick Partner traffic in Simulations.",
  "tutorials.rateLimit.runDone":
    "The saved run sends 20 requests per second into a limiter with a 10-per-second quota.",
  "tutorials.rateLimit.rejectedTitle": "Watch requests refused",
  "tutorials.rateLimit.rejectedGoal": "Hover Rate Limiter and watch Rejected reach at least 10.",
  "tutorials.healthChecks.title": "Health checks",
  "tutorials.healthChecks.summary": "Compare a zone outage with and without health checks at the load balancer.",
  "tutorials.healthChecks.withoutTitle": "Run without health checks",
  "tutorials.healthChecks.withoutGoal": "Click Live, then pick Zone outage: no health checks in Simulations.",
  "tutorials.healthChecks.withoutDone": "This seeded Drill keeps both zones in rotation when one goes down.",
  "tutorials.healthChecks.lossTitle": "Watch requests get dropped",
  "tutorials.healthChecks.lossGoal": "Hover Checkout API b and watch Dropped rise after its zone goes down.",
  "tutorials.healthChecks.lossDone":
    "Without health checks, the load balancer keeps sending requests into the down zone.",
  "tutorials.healthChecks.withTitle": "Run with health checks",
  "tutorials.healthChecks.withGoal": "Pick Zone outage: health checks in Simulations to replay the same outage.",
  "tutorials.healthChecks.withDone": "The same seed and traffic isolate the effect of health checks.",
  "tutorials.healthChecks.protectionTitle": "Watch the surviving zone serve",
  "tutorials.healthChecks.protectionGoal":
    "Hover Entry load balancer and watch the run finish: zone a keeps serving with at most one dropped request.",
  "tutorials.healthChecks.protectionDone":
    "Health checks avoid the down zone while the surviving zone carries the traffic.",
  "tutorials.healthChecks.example": "Explore the zone outage Drill",
  "tutorials.deadLetters.title": "Dead letters",
  "tutorials.deadLetters.runTitle": "Run poison messages",
  "tutorials.deadLetters.runGoal": "Click Live, then pick Poison invoices in Simulations.",
  "tutorials.deadLetters.runDone": "This seeded run makes every ledger attempt fail so commands need redelivery.",
  "tutorials.deadLetters.watchTitle": "Watch dead letters accumulate",
  "tutorials.deadLetters.watchGoal": "Hover invoice.commands and watch Dead-lettered reach at least one.",
  "tutorials.deadLetters.watchDone":
    "A command that exhausts its deliveries goes to the dead-letter queue instead of retrying forever.",
  "tutorials.deadLetters.maxTitle": "Set Max deliveries",
  "tutorials.deadLetters.maxGoal":
    "Double-click invoice.commands, open Simulation in Properties, set Max deliveries to 3, then press Tab.",
  "tutorials.scaleToZero.coldTitle": "Watch an instance start",
  "tutorials.deadLetters.replayTitle": "Plan a replay",
  "tutorials.deadLetters.replayDone":
    "A replay is an explicit recovery decision after investigating and fixing the cause.",
  "tutorials.savedSimulations.runName": "Narrated retries",
  "tutorials.savedSimulations.checkoutName": "Checkout",
  "tutorials.savedSimulations.paymentsName": "Payments",
  "tutorials.savedSimulations.pauseNote":
    "Payments is failing some calls. Watch Checkout retry, then Continue to let Payments recover and evaluate goodput.",
  "tutorials.loadShedding.liveTitle": "Start the practice run",
  "tutorials.loadShedding.liveGoal":
    "Click Live, then pick Traffic spike in Simulations. Traffic waits for your injection.",
  "tutorials.loadShedding.liveDone": "The saved seed makes this practice run repeatable, with no automatic traffic.",
  "tutorials.loadShedding.capTitle": "Bound the waiting queue",
  "tutorials.loadShedding.capGoal":
    "Leave Live. Double-click API, open Simulation, then Advanced · queue. Set Queue limit to 10 and press Tab.",
  "tutorials.loadShedding.capDone": "The API now keeps at most 10 waiting requests and refuses new ones when full.",
  "tutorials.loadShedding.boundedTitle": "Repeat the spike",
  "tutorials.loadShedding.boundedGoal":
    "Go Live, pick Traffic spike, then right-click Client and pick Inject, then 100 again. Hover API to watch Shed rise while its waiting queue stays at most 10.",
  "tutorials.loadShedding.boundedDone": "Excess requests are refused while the waiting queue stays bounded.",
  "tutorials.loadShedding.title": "Load shedding",
  "tutorials.loadShedding.summary": "Inject a spike, bound the API queue and watch excess requests get refused.",
  "tutorials.loadShedding.clientName": "Client",
  "tutorials.loadShedding.apiName": "API",
  "tutorials.loadShedding.dbName": "Slow database",
  "tutorials.loadShedding.spikeName": "Traffic spike",
  "tutorials.loadShedding.spikeTitle": "Run a traffic spike",
  "tutorials.loadShedding.spikeGoal": "Right-click Client, open Inject and pick 100.",
  "tutorials.loadShedding.spikeDone": "Inject sends 100 requests while the slow database keeps the API busy.",
  "tutorials.loadShedding.backlogTitle": "Watch the backlog grow",
  "tutorials.loadShedding.backlogGoal":
    "Hover API and watch its backlog grow while requests wait for the slow database.",
  "tutorials.loadShedding.backlogDone": "A slow dependency holds work in flight while new arrivals queue behind it.",
  "tutorials.studyCheckout.title": "Design study: checkout at tenfold traffic",
  "tutorials.studyCheckout.storefront": "Storefront",
  "tutorials.studyCheckout.checkout": "Checkout",
  "tutorials.studyCheckout.payments": "Payments partner",
  "tutorials.studyCheckout.orders": "Orders DB",
  "tutorials.studyCheckout.tenfoldRun": "Traffic × 10",
  "tutorials.studyCheckout.quotaRun": "Partner quota",
  "tutorials.studyCheckout.noDrops": "No checkout drops",
  "tutorials.studyCheckout.rushTitle": "Survive tenfold traffic",
  "tutorials.studyCheckout.ordersTitle": "Keep orders durable",
  "tutorials.studyCheckout.ordersDone":
    "The database and event path sketch an outbox; the real service must commit the order and outbox row in one transaction.",
  "tutorials.studyCheckout.quotaTitle": "Respect the partner’s quota",
  "tutorials.studyCheckout.quotaDone":
    "A bounded connection pool paces partner calls; extra work waits upstream and still needs a capacity plan.",
  "tutorials.studyCheckout.reference": "Open the reference design",
  "tutorials.studyDispatch.title": "Design study: dinner-rush dispatch",
  "tutorials.studyDispatch.couriers": "Courier pings",
  "tutorials.studyDispatch.pings": "Location topic",
  "tutorials.studyDispatch.dispatcher": "Dispatcher",
  "tutorials.studyDispatch.rushRun": "Dinner rush",
  "tutorials.studyDispatch.partitionsRun": "More partitions",
  "tutorials.studyDispatch.bounded": "Backlog bounded",
  "tutorials.studyDispatch.rushTitle": "Handle the dinner rush",
  "tutorials.studyDispatch.rushDone":
    "More active consumers can keep incoming pings from accumulating behind the topic.",
  "tutorials.studyDispatch.fixTitle": "Fix the partition ceiling",
  "tutorials.studyDispatch.fixDone": "Partitions bound useful consumer parallelism within a consumer group.",
  "tutorials.studyDispatch.reference": "Open the reference design",
  "tutorials.studyPayments.title": "Design study: safe payments",
  "tutorials.studyPayments.checkout": "Checkout",
  "tutorials.studyPayments.payments": "Payments",
  "tutorials.studyPayments.psp": "PSP",
  "tutorials.studyPayments.brownoutRun": "PSP brownout",
  "tutorials.studyPayments.poisonRun": "Poison disputes",
  "tutorials.studyPayments.disputeType": "DisputeOpened",
  "tutorials.studyPayments.safeDone":
    "Idempotent declares safe retries in this model; production consumers must deduplicate, and the outbox must share the payment transaction.",
  "tutorials.studyPayments.brownoutTitle": "Survive a PSP brownout",
  "tutorials.studyPayments.brownoutDone":
    "Timeouts end long waits and an open breaker fails fast while the PSP recovers.",
  "tutorials.studyPayments.poisonTitle": "Dead-letter poison disputes",
  "tutorials.studyPayments.poisonDone":
    "After the delivery limit, the broker parks poison disputes on its dead-letter path for investigation.",
  "tutorials.studyPayments.reference": "Open the reference design",
  "tutorials.studyFanout.title": "Design study: notification fan-out",
  "tutorials.studyFanout.source": "Notification events",
  "tutorials.studyFanout.events": "Notification router",
  "tutorials.studyFanout.emailSender": "Email sender",
  "tutorials.studyFanout.smsSender": "SMS sender",
  "tutorials.studyFanout.pushSender": "Push sender",
  "tutorials.studyFanout.email": "Email provider",
  "tutorials.studyFanout.sms": "SMS provider",
  "tutorials.studyFanout.push": "Push provider",
  "tutorials.studyFanout.limitsRun": "Provider limits",
  "tutorials.studyFanout.outageRun": "SMS outage",
  "tutorials.studyFanout.emailDuringOutage": "Email delivers while SMS is down",
  "tutorials.studyFanout.pushDuringOutage": "Push delivers while SMS is down",
  "tutorials.studyFanout.limitsTitle": "Respect all three provider limits",
  "tutorials.studyFanout.limitsDone": "A separate connection pool paces each provider without raising its quota.",
  "tutorials.studyFanout.queuesTitle": "Give each channel its own dead-letter path",
  "tutorials.studyFanout.queuesDone":
    "Separate queues isolate waiting work, and a dead-letter path preserves messages that exhaust delivery attempts.",
  "tutorials.studyFanout.outageTitle": "Survive the SMS outage",
  "tutorials.studyFanout.outageDone":
    "One provider's outage stays in its channel; exhausted messages remain available for investigation.",
  "tutorials.studyFanout.reference": "Open the notification reference",
  "tutorials.studyRag.title": "Design study: a RAG latency budget",
  "tutorials.studyRag.questions": "Questions",
  "tutorials.studyRag.embeddings": "RAG service and embeddings",
  "tutorials.studyRag.index": "Vector search",
  "tutorials.studyRag.llm": "Answer model",
  "tutorials.studyRag.questionsRun": "Repeated questions",
  "tutorials.studyRag.reindexRun": "Reindex under load",
  "tutorials.studyRag.budgetTitle": "Answer within 2 seconds p95",
  "tutorials.studyRag.budgetDone":
    "The waiting caller's p95 measures the whole downstream answer path, not just its own processing time.",
  "tutorials.studyRag.cacheTitle": "Cache repeated questions",
  "tutorials.studyRag.samplingDone":
    "Share independently samples each outgoing Request. These percentages approximate reduced downstream traffic; they do not connect cache misses to retrieval and model calls.",
  "tutorials.studyRag.reindexTitle": "Survive the reindex",
  "tutorials.studyRag.sampledReindexDone":
    "Search headroom keeps the sampled workload within its latency budget during reindexing. Its p95 measures independently sampled Requests, not correlated cache hit and miss paths or answer quality.",
  "tutorials.studyRag.reference": "Open the RAG reference",
  "tutorials.studyCells.title": "Design study: bookings in cells",
  "tutorials.studyCells.travellers": "Travellers",
  "tutorials.studyCells.global": "Global routing",
  "tutorials.studyCells.east": "East region entry",
  "tutorials.studyCells.booking": "Bookings",
  "tutorials.studyCells.deployRun": "Bad cell deploy",
  "tutorials.studyCells.evacuateRun": "Evacuate East",
  "tutorials.studyCells.splitTitle": "Split the service into cells",
  "tutorials.studyCells.splitDone":
    "Each cell owns its service; regional routing distributes requests without making one cell call another.",
  "tutorials.studyCells.deployTitle": "Contain a bad deploy",
  "tutorials.studyCells.deployDone": "Independent cells contain a bad build's failures to the cell that received it.",
  "tutorials.studyCells.evacuateTitle": "Evacuate a region",
  "tutorials.studyCells.evacuateDone":
    "A healthy second region with spare capacity takes bookings when the first region's entry goes down.",
  "tutorials.studyCells.reference": "Open the cell-based bookings reference",
  "workbench.checkDiagram": "Check diagram",
  "workbench.systemTheme": "Match system",
  "workbench.tools": "Tools",
  "workbench.select": "Select",
  "workbench.addInLive": "Back to editing to add parts",
  "workbench.annotateInLive": "Back to editing to add notes",
  "workbench.checks": "Checks",
  "workbench.common": "Common",
  "workbench.pin": "Pin open",
  "workbench.unpin": "Close library",
  "workbench.shortcuts": "Shortcuts",
  "workbench.checksName": "Checks, {warnings}",
  // The rail's Comments button, for screen readers. {count} comments aren't resolved yet.
  "workbench.commentsName": "Comments, {count, plural, one {# open} other {# open}}",
  "workbench.warnings": "{count, plural, one {# warning} other {# warnings}}",
  "workbench.readNote": "Read note",
  "workbench.earlier": "Earlier",
  "workbench.later": "Later",
  "workbench.noteIndex": "Note {index, number} of {total, number}",
  "workbench.moreTools": "More tools",
  "workbench.sheetPeek": "Peek",
  "workbench.sheetHalf": "Half height",
  "workbench.sheetFull": "Full height",
  "workbench.speed": "Speed",
  "live.zoneTrouble": "{failing, number} failing · {stressed, number} stressed",
  "live.zoneFailing": "{failing, plural, one {# failing} other {# failing}}",
  "live.zoneStressed": "{stressed, plural, one {# stressed} other {# stressed}}",
  "tutorials.routeByAddress.title": "Send Orders to the right service",
  "tutorials.routeByAddress.summary":
    "Match an address to its service and recover from a refusal. Address routing keeps responsibilities apart; first complete the gateway lesson (four minutes).",
  "tutorials.routeByAddress.app": "Practice app",
  "tutorials.routeByAddress.gateway": "API gateway",
  "tutorials.routeByAddress.orders": "Orders request",
  "tutorials.routeByAddress.users": "Users request",
  "tutorials.routeByAddress.unknown": "Unknown address",
  "tutorials.routeByAddress.mix": "Address mix",
  "tutorials.routeByAddress.finish":
    "You corrected a rule; traces and fresh completions showed matching, refusal and Default forwarding. First match wins before Default, and this model does not use regular expressions.",
  "tutorials.routeByAddress.inspectTitle": "Read the traffic mix",
  "tutorials.routeByAddress.inspectGoal":
    "Select the app and open Traffic mix in Properties. Read the two addresses and markers, then press Done.",
  "tutorials.routeByAddress.inspectDone":
    "A marker follows an addressed request; its name does not choose the destination.",
  "tutorials.routeByAddress.routeTitle": "Choose {orders}",
  "tutorials.routeByAddress.routeGoal":
    "Open the gateway Properties, then expand Route table and open rule 1. Select {orders} as a target, then clear {users} so {orders} is the only target.",
  "tutorials.routeByAddress.openTable": "Open Route table to edit its rules and Default.",
  "tutorials.routeByAddress.routeDone": "The keyed rule now sends its matching address only to {orders}.",
  "tutorials.routeByAddress.watchTitle": "Trace a matched request",
  "tutorials.routeByAddress.watchGoal":
    "Go Live and pick {mix}. On {orders}, choose Trace next message from here and follow its address, matched rule and destination. Both services should process work.",
  "tutorials.routeByAddress.watchDone":
    "The trace records the address, matched rule and destination; this is address matching.",
  "tutorials.routeByAddress.refuseTitle": "Read a refused address",
  "tutorials.routeByAddress.refuseGoal":
    "Pick {unknown} and read the gateway refusal. No rule matches this old address, so it is rejected 404.",
  "tutorials.routeByAddress.refuseDone":
    "The supplied unknown address was refused rather than distributed to a random service.",
  "tutorials.routeByAddress.defaultTitle": "Restore Default forwarding",
  "tutorials.routeByAddress.defaultGoal":
    "Return to editing and open the gateway Properties and Route table. Open Default, choose Forward and keep {orders} as the target. Rules use first match; Default runs last.",
  "tutorials.routeByAddress.defaultDone": "Unmatched addresses now have a fallback; earlier matching rules still win.",
  "tutorials.routeByAddress.replayTitle": "Replay the unknown address",
  "tutorials.routeByAddress.replayGoal":
    "Go Live, pick {unknown} again and read {orders}. Five fresh completions show Default forwarding after the change.",
  "tutorials.routeByAddress.replayDone":
    "Fresh unknown-address requests reached {orders}; old refusals cannot satisfy this check.",
  "tutorials.networkPolicy.title": "Follow an allowed and a denied path",
  "tutorials.networkPolicy.summary":
    "Compare allowed work with a denial, then allow the denied path. Policy decisions differ from failed attempts; first learn Properties and Live (four minutes).",
  "tutorials.networkPolicy.browser": "Browser",
  "tutorials.networkPolicy.probe": "Admin exercise",
  "tutorials.networkPolicy.api": "Public API",
  "tutorials.networkPolicy.admin": "Admin API",
  "tutorials.networkPolicy.traffic": "Web and admin traffic",
  "tutorials.networkPolicy.finish":
    "You allowed a denied connection; fresh {admin} completions showed the effect with the same seeded traffic. This models policy and transit, not a packet-level appliance or complete vendor rulebase.",
  "tutorials.networkPolicy.predictTitle": "Predict the policy result",
  "tutorials.networkPolicy.predictGoal":
    "Select the denied connection and read Rule and Only pass. Predict which of {web} and {probe} passes, then press Done; neither contains secrets.",
  "tutorials.networkPolicy.predictDone": "{probe} has a deny rule; your prediction is a reading acknowledgment.",
  "tutorials.networkPolicy.observeTitle": "Compare allowed and blocked",
  "tutorials.networkPolicy.observeGoal":
    "Go Live and pick {traffic}. Read {policy}: {api} processes work, {probe} is blocked, and {admin} processes nothing.",
  "tutorials.networkPolicy.observeDone":
    "Allowed completions and blocked counts come from the same run; blocked is separate from failed and dropped.",
  "tutorials.networkPolicy.allowTitle": "Allow the admin path",
  "tutorials.networkPolicy.allowGoal":
    "Select {admin}’s incoming connection and set Rule to Allow in Properties. Keep its {probe} filter so the experiment changes only policy.",
  "tutorials.networkPolicy.allowDone": "The connection now allows {probe}; replay tests its effect.",
  "tutorials.networkPolicy.replayTitle": "Replay the same traffic",
  "tutorials.networkPolicy.replayGoal":
    "Restart {traffic} and read {admin}. Compare five fresh completions with zero before.",
  "tutorials.networkPolicy.replayDone": "The same seeded traffic reaches {admin} after the policy change.",
  "tutorials.networkPolicy.readTitle": "Explain the difference",
  "tutorials.networkPolicy.readGoal":
    "Read the result, then press Done. What changed was policy; the web and admin traffic stayed the same.",
  "tutorials.networkPolicy.readDone": "Your acknowledgment records reading; the preceding counters supply evidence.",
  "tutorials.checksAndFixes.title": "Turn a warning into evidence",
  "tutorials.checksAndFixes.summary":
    "Repair an unread topic and distinguish advice from simulated evidence. A document fix needs verification; first learn quick-add and Undo (four minutes).",
  "tutorials.checksAndFixes.topic": "Practice events",
  "tutorials.checksAndFixes.worker": "Event worker",
  "tutorials.checksAndFixes.burst": "Small event burst",
  "tutorials.checksAndFixes.finish":
    "You added a consumer and used Undo to restore the warning; the saved burst supplied simulated evidence. Zero warnings does not prove a production system correct.",
  "tutorials.checksAndFixes.openTitle": "Read the unread-topic finding",
  "tutorials.checksAndFixes.openGoal":
    "Open Checks and select the unread-topic finding. Expand Why: publishing is not the same as processing.",
  "tutorials.checksAndFixes.openDone":
    "Checks found incoming traffic with no reader; this is static advice about the document.",
  "tutorials.checksAndFixes.fixTitle": "Add the offered consumer",
  "tutorials.checksAndFixes.fixGoal":
    "Choose Add a consumer, pick Service, name it {worker} and press Enter. Confirm that the finding disappears.",
  "tutorials.checksAndFixes.fixDone":
    "A real consumer connection now reads the topic; static advice tracks the document.",
  "tutorials.checksAndFixes.undoTitle": "Undo the repair",
  "tutorials.checksAndFixes.undoGoal":
    "Press Undo once. The consumer and connection disappear together, and the unread-topic finding returns.",
  "tutorials.checksAndFixes.undoDone": "Undo restored the original topology and its finding.",
  "tutorials.checksAndFixes.reapplyTitle": "Reapply the consumer fix",
  "tutorials.checksAndFixes.reapplyGoal":
    "Choose Add a consumer again, pick Service and name it {worker}. Confirm that the finding disappears with the connection.",
  "tutorials.checksAndFixes.reapplyDone": "The topology has a reader again; this is still not a production result.",
  "tutorials.checksAndFixes.evidenceTitle": "Run the saved burst in Checks",
  "tutorials.checksAndFixes.evidenceGoal":
    "In Checks, choose Run simulations and inspect the completed {burst}. This adds evidence; it does not apply another repair.",
  "tutorials.checksAndFixes.evidenceDone":
    "Checks completed the saved burst on this document; simulated evidence is separate from static advice.",
  "tutorials.kafkaTopic.billingGroupTitle": "Name the {name} group",
  "tutorials.kafkaTopic.billingGroupGoal":
    "Select {name}, select its incoming connection and set Consumer group to {group} in Properties. This stable group identity owns one stream copy.",
  "tutorials.kafkaTopic.emailGroupTitle": "Name the {name} group",
  "tutorials.kafkaTopic.emailGroupGoal":
    "Select {name} and its incoming connection, then set Consumer group to {group}. A different identity receives a separate stream copy.",
  "tutorials.kafkaTopic.groupDone":
    "The connection now names its consumer group; readers sharing that name would compete for its copy.",
  "tutorials.queueWorkers.predictTitle": "Predict the second worker’s effect",
  "tutorials.queueWorkers.predictGoal":
    "Before adding worker two, predict: does each worker receive every message, or do they share one delivery per job? Press Done after your prediction.",
  "tutorials.queueWorkers.predictDone":
    "This records a prediction; the Live counters will test the shared-work explanation.",
  "tutorials.cacheAside.cacheShareTitle": "Set the cache share",
  "tutorials.cacheAside.cacheShareGoal":
    "Select Redis and its incoming connection. In Simulation, set Share of messages to 80%; observe that only this connection changed.",
  "tutorials.cacheAside.databaseShareTitle": "Set the database share",
  "tutorials.cacheAside.databaseShareGoal":
    "Select {database} and its incoming connection. In Simulation, set Share of messages to 20%; both independent shares are now configured.",
  "tutorials.outbox.compensationTitle": "Read the compensation point",
  "tutorials.outbox.compensationGoal":
    "Read the paused compensation note, then press Done. The run simulates message routing; the narrative assumes an atomic database-and-outbox write, which this model does not prove.",
  "tutorials.webhooks.summaryVerified":
    "Observe a queue protect a webhook sender during an outage. Parked work separates acceptance from downstream delivery; first learn Live narration (three minutes).",
  "tutorials.webhooks.noteGoalVerified":
    "Read the paused note and predict whether queued webhooks will be parked or dropped, then press Continue. The queue protects the sender from downstream waiting.",
  "tutorials.webhooks.finishVerified":
    "You continued an outage run; its expectation showed that webhooks were parked rather than dropped. What delivery and deduplication guarantees would a real sender require?",
  "tutorials.fanout.summaryVerified":
    "Configure which Message reaches the SMS queue after observing an outage. Independent channels isolate waiting work; first learn Live and Properties (three minutes).",
  "tutorials.fanout.filterDoneVerified":
    "The filter is configured to pass only the selected Message; this check does not prove delivery or repair the provider outage.",
  "tutorials.fanout.finishVerified":
    "You watched SMS wait and configured its Message filter; the check verified that configuration. Optionally rerun to observe which Message arrives, keeping the provider outage separate.",
  "tutorials.partitions.summaryVerified":
    "Compare six edited partitions with a saved eight-partition run. Partitions limit active readers in one group; first learn Live Properties (three minutes).",
  "tutorials.partitions.rerunGoalVerified":
    "You set six in the document. Now pick Give every reader a partition: its saved setup deliberately replaces six with eight, letting all eight readers work; compare their completions.",
  "tutorials.partitions.finishVerified":
    "You set six partitions; the named comparison’s effective eight and reader completions showed the saved setup’s effect. How many readers could your six-partition configuration use?",
  "tutorials.outbox.summaryVerified":
    "Find the saga’s compensation point in a repeatable checkout run. Compensation explains recovery after a decline; first learn Live narration (three minutes). Atomic outbox persistence is an assumption here.",
  "tutorials.outbox.declineGoalVerified":
    "Pick Declines and flaky payments, then wait for the paused fraud-rule note. Read where the saga releases reserved stock and cancels the order before moving on.",
  "tutorials.outbox.finishVerified":
    "You traced a checkout and reached the paused compensation point; its saved run showed the message flow while narration explained the stock release. Atomic outbox persistence remains a modeling assumption.",
  "tutorials.dependencies2.summaryVerified":
    "Document a secret setting reference on a Config connection. References explain dependencies without exposing values; first learn Dependencies (two minutes).",
  "tutorials.dependencies2.finishVerified":
    "You added a setting and locked its reference; the Config connection showed the documented dependency. No secret value is stored, and this does not provision a secret.",
  "tutorials.apiGateway.summaryVerified":
    "Build one gateway that distributes work to Orders and Users. One entry point hides service topology; first learn quick-add (four minutes). Address matching comes in the next lesson.",
  "tutorials.apiGateway.addUsersGoalVerified":
    "Now add Users independently: connect a Service from the gateway and name it {name}. Both services should share the same entry point.",
  "tutorials.apiGateway.finishVerified":
    "You connected two services behind one gateway; both processed counts showed distribution. Which requests need address matching instead?",
  "tutorials.kafkaTopic.summaryVerified":
    "Give Billing and Email separate consumer groups and observe both streams. Independent groups let responsibilities consume every event; first learn quick-add and Properties (four minutes).",
  "tutorials.kafkaTopic.finishVerified":
    "You named two consumer groups; both completion counts showed that each received the stream. A queue in the next lesson shares one copy among workers instead.",
  "tutorials.queueWorkers.summaryVerified":
    "Share a queue between two workers and compare deliveries with completions. Competing workers divide work without multiplying it; first learn quick-add (three minutes).",
  "tutorials.queueWorkers.watchGoalVerified":
    "Compare both workers’ processed counts with deliveries from {queue}. Wait for both to process five and the totals to agree; in-flight work can make completions temporarily lower.",
  "tutorials.queueWorkers.finishVerified":
    "You added a competing worker; the delivery and completion totals showed shared work. In-flight jobs explain why these totals need not agree at every instant.",
  "tutorials.cacheAside.summaryVerified":
    "Approximate an 80% cache hit ratio using two independent message shares. Comparing store traffic explores a load assumption; first learn connection Properties (three minutes).",
  "tutorials.cacheAside.finishVerified":
    "You set two independent shares; Redis and PostgreSQL completion counts showed the sampled load split. This approximates a hit ratio and does not execute correlated cache hits and misses.",
  "tutorials.loadBalancer.summaryVerified":
    "Reduce a replicated service’s capacity and observe fresh progress. Replicas spread load; first learn Properties (three minutes). Lowering the count models capacity loss, not an individual replica outage.",
  "tutorials.loadBalancer.faultGoalVerified":
    "Lower Replicas to 2 in {service}’s Edit properties, Simulation section. This reduces aggregate capacity; it does not take down a specific replica.",
  "tutorials.loadBalancer.finishVerified":
    "You lowered the replica count; ten fresh completions showed continued work with less capacity. This count-based model does not identify an individual replica failure.",
  "tutorials.routeByAddress.ordersService": "Orders service",
  "tutorials.routeByAddress.usersService": "Users service",
  "tutorials.checksAndFixes.readTitle": "Read why a consumer matters",
  "tutorials.checksAndFixes.readGoal":
    "Select the unread-topic finding and expand Why. Read why publishing is not the same as processing, then press Done.",
  "tutorials.checksAndFixes.readDone":
    "You acknowledged the explanation; the static finding identifies the missing reader.",
  "tutorials.checksAndFixes.api": "Event API",
  "tutorials.cacheAside.cacheShareDone":
    "The cache connection now has an 80% share; this is an independent traffic choice.",
  "tutorials.cacheAside.databaseShareDone":
    "The database connection now has a 20% share; comparing Live work tests this load assumption.",
  "tutorials.kafkaTopic.watchGroupsGoal":
    "Watch {billing} and {email} until each has processed ten messages. Their groups are {billingGroup} and {emailGroup}; each receives its own copy.",
  "planning.sequence.title": "Sequence diagram",
  "planning.sequence.subtitle": "The whole journey of {title}, every copy included, in the order things happened.",
  "planning.sequence.travelling": " It is still travelling: this is the journey so far.",
  "planning.sequence.copy": "Copy as Mermaid",
  "planning.sequence.copyFailed": "The browser didn't allow copying. Try again, or download the SVG.",
  "planning.sequence.copied": "Copied the sequence diagram as Mermaid.",
  "planning.sequence.exportFailed": "Could not export the sequence. Retry, or choose another format.",
  "planning.sequence.details": "Sequence details",
  "planning.sequence.participants": "Participants",
  "planning.sequence.timing": "Messages and timing",
  "tutorials.resourceHeadroom.title": "Explain a capacity ceiling",
  "tutorials.resourceHeadroom.summary":
    "Explain why a CPU-limited image worker queues work, then replay with more capacity. This separates assumptions from observations; first try Capacity. About four minutes.",
  "tutorials.resourceHeadroom.worker": "Image worker",
  "tutorials.resourceHeadroom.runName": "Twenty images",
  "tutorials.resourceHeadroom.assumptionsTitle": "Read the assumptions",
  "tutorials.resourceHeadroom.assumptionsGoal":
    "Open {worker} in Properties. Read Simulation: eight concurrent jobs, 100 ms latency, 200 CPU-ms per job and a 1,000m CPU limit. These are supplied assumptions.",
  "tutorials.resourceHeadroom.assumptionsDone": "Thread slots and CPU work are separate inputs to the model.",
  "tutorials.resourceHeadroom.ceilingTitle": "Find the binding ceiling",
  "tutorials.resourceHeadroom.ceilingGoal":
    "Read the capacity explanation in Properties. CPU allows 1,000 ÷ 200 = 5 jobs/s; eight slots alone would allow 80/s. Which constraint binds?",
  "tutorials.resourceHeadroom.ceilingDone":
    "CPU binds at five jobs/s per replica. This is configured arithmetic, not a production measurement.",
  "tutorials.resourceHeadroom.predictTitle": "Predict the burst",
  "tutorials.resourceHeadroom.predictGoal":
    "{run} arrive over one second. Predict whether one replica can keep up, then choose Done. Look for waiting jobs, not just failures.",
  "tutorials.resourceHeadroom.predictDone": "The incoming burst exceeds the five jobs/s ceiling, so work must wait.",
  "tutorials.resourceHeadroom.backlogTitle": "Observe waiting work",
  "tutorials.resourceHeadroom.backlogGoal":
    "Go Live and pick {run}. Watch {queue} build a backlog with the one-replica worker.",
  "tutorials.resourceHeadroom.backlogDone":
    "Waiting jobs are observed in this run; they are distinct from the steady-state capacity estimate.",
  "tutorials.resourceHeadroom.replicasTitle": "Double the replicas",
  "tutorials.resourceHeadroom.replicasGoal":
    "Open {worker} → Edit properties → Simulation. Set Replicas to 2 and press Enter. The saved burst has no replica override, so it inherits this setting.",
  "tutorials.resourceHeadroom.replicasDone": "Two replicas double the assumed CPU capacity to ten jobs/s.",
  "tutorials.resourceHeadroom.replayTitle": "Replay the same twenty",
  "tutorials.resourceHeadroom.replayGoal":
    "Pick Free play, then {run} again to start a fresh replay. Keep seed 7, scale one and the same twenty images. Observe all twenty complete and the queue empty in the new run.",
  "tutorials.resourceHeadroom.replayDone":
    "The new run completes all twenty images; an old cumulative count cannot prove this comparison.",
  "tutorials.resourceHeadroom.demandTitle": "Revisit higher demand",
  "tutorials.resourceHeadroom.demandGoal": "Open Inputs and set Traffic × to 2. The same burst shape is now doubled.",
  "tutorials.resourceHeadroom.demandDone":
    "Higher offered demand consumes headroom without changing per-replica CPU capacity.",
  "tutorials.resourceHeadroom.finish":
    "You doubled the worker replicas; a fresh replay completed the same twenty images and emptied the queue. Static headroom depends on supplied work and resource assumptions: startup delays, transient queues and unknown managed-service budgets need separate evidence.",
  "tutorials.sequenceEvidence.title": "Explain one request’s journey",
  "tutorials.sequenceEvidence.summary":
    "Trace one order and download its Sequence SVG as evidence. This makes a journey explainable; first try Read a node. About four minutes.",
  "tutorials.sequenceEvidence.liveTitle": "Run the pipeline",
  "tutorials.sequenceEvidence.liveGoal":
    "Go Live and pick Black Friday: 2,000 orders/s. This saved run supplies the traffic and seed.",
  "tutorials.sequenceEvidence.liveDone": "A repeatable run gives the trace a clear context.",
  "tutorials.sequenceEvidence.traceTitle": "Trace from Storefront",
  "tutorials.sequenceEvidence.traceGoal":
    "Pause Live and restart the saved run, then right-click Storefront → Trace next message. Keyboard: select Storefront with Ctrl+K, then Shift+F10. Press Play, choose 8× and read a request or wait hop when the journey finishes.",
  "tutorials.sequenceEvidence.traceDone":
    "The card follows one root message and its copies, rather than summarizing every request.",
  "tutorials.sequenceEvidence.sequenceTitle": "Open the same journey",
  "tutorials.sequenceEvidence.sequenceGoal":
    "Choose Sequence diagram on the trace card. Compare an arrow and its timing with the hop you just read.",
  "tutorials.sequenceEvidence.sequenceDone":
    "Sequence is built from this trace’s events, including its copies and replies.",
  "tutorials.sequenceEvidence.exportTitle": "Download the evidence",
  "tutorials.sequenceEvidence.exportGoal":
    "Choose SVG or Copy as Mermaid in Sequence diagram. Either completed export counts for this same trace. A failed operation offers Retry; no clipboard read is needed.",
  "tutorials.sequenceEvidence.exportDone":
    "The export completed for this trace. Its identity and successful bytes matter, rather than just clicking a button.",
  "tutorials.sequenceEvidence.limitsTitle": "Explain its limits",
  "tutorials.sequenceEvidence.limitsGoal":
    "Press Escape to return to the trace. What does this journey show? It cannot establish a p95 distribution or every branch taken by every request. Choose Done after reading.",
  "tutorials.sequenceEvidence.limitsDone":
    "One trace is evidence of one journey, with the model’s sampling and truncation limits.",
  "tutorials.sequenceEvidence.finish":
    "You traced an order and exported that same journey from Sequence. One journey explains individual calls and waits; use aggregate readouts and more traces to reason about the whole workload.",
  "tutorials.authorASimulation.title": "Make a repeatable experiment",
  "tutorials.authorASimulation.summary":
    "Author a burst, a paused note and an end expectation, then save and replay. A repeatable experiment makes a comparison defensible; first try Saved simulations. About five minutes.",
  "tutorials.authorASimulation.client": "Client",
  "tutorials.authorASimulation.queue": "Jobs queue",
  "tutorials.authorASimulation.worker": "Worker",
  "tutorials.authorASimulation.runName": "Ten jobs",
  "tutorials.authorASimulation.noteText": "Watch Worker complete this burst before judging the result.",
  "tutorials.authorASimulation.expectationText": "Worker completes 10",
  "tutorials.authorASimulation.burstTitle": "Run a ten-job draft",
  "tutorials.authorASimulation.burstGoal":
    "Go Live → More → Simulations… → New simulation. Name it {run}. Add traffic: ten jobs from {client}, spread over 1 s. In Details set Stop after to 4 s; keep seed 7. Choose Run before Save.",
  "tutorials.authorASimulation.burstDone":
    "Run plays the working draft immediately; the diagram has no saved definition yet.",
  "tutorials.authorASimulation.noteTitle": "Add a paused note",
  "tutorials.authorASimulation.noteGoal":
    "Reopen More → Simulations…. In Timeline add Note at 0.5 s, write a short observation, add {worker} as focus and check Pause. Choose Run again without saving.",
  "tutorials.authorASimulation.noteDone": "The draft now carries a focused pause; the note’s exact words are yours.",
  "tutorials.authorASimulation.saveTitle": "Define the end result",
  "tutorials.authorASimulation.saveGoal":
    "Reopen Simulations…. In Expectations add {worker} completes 10: {worker}, processed, ≥ 10, at the end. Save. An end check waits for the run to finish; always would check throughout the run.",
  "tutorials.authorASimulation.saveDone":
    "Save writes traffic, note, seed, length and the end expectation into this sandbox diagram.",
  "tutorials.authorASimulation.pauseTitle": "Run the saved definition",
  "tutorials.authorASimulation.pauseGoal":
    "Close Simulations… if it is open, then select {run} in the Live bar. Read its focused note when the saved run pauses.",
  "tutorials.authorASimulation.pauseDone":
    "The saved definition pauses at half a second; it has not decided the end expectation yet.",
  "tutorials.authorASimulation.continueTitle": "Continue the experiment",
  "tutorials.authorASimulation.continueGoal":
    "Close Simulations… if needed, then choose Continue on the narration note. This resumes the current run; it does not start a fresh burst.",
  "tutorials.authorASimulation.continueDone": "The same run continues after the paused note.",
  "tutorials.authorASimulation.resultTitle": "Inspect the decided check",
  "tutorials.authorASimulation.resultGoal":
    "Use 8× speed if you like. Wait until {worker} completes 10 is met at the end. This is evidence for the declared experiment, not proof that the architecture is correct.",
  "tutorials.authorASimulation.resultDone": "All ten jobs completed before this run ended.",
  "tutorials.authorASimulation.replayTitle": "Repeat the result",
  "tutorials.authorASimulation.replayGoal":
    "Press Restart. If paused, press Play; then Continue at the note again. Keep seed, traffic, setup and timeline unchanged; wait for the same end expectation to pass in the new run.",
  "tutorials.authorASimulation.replayDone":
    "A second run reached the same declared end result; the previous run’s green check did not count.",
  "tutorials.authorASimulation.finish":
    "You authored and saved ten jobs, a focused pause and an end expectation; two runs completed the same ten jobs. Repetition holds the seed and setup fixed, while a useful real experiment also challenges the assumptions.",
  "tutorials.ratesAndInputs.summaryV2":
    "Compare source Rate in Free play with a saved traffic profile, then inspect Traffic × and sampling Scale. First try Request or Message; about three minutes.",
  "tutorials.ratesAndInputs.liveGoalV2":
    "Pick {run}. Its own constant profile supplies 6 requests/s, independently of the source Rate you just edited.",
  "tutorials.ratesAndInputs.liveDoneV2":
    "{run} supplies its own rate and seed; saved setup can also override diagram properties.",
  "tutorials.ratesAndInputs.watchGoalV2":
    "Hover {service}, or select it and open Properties, and watch at least 30 requests complete.",
  "tutorials.ratesAndInputs.finishV2":
    "You changed source Rate and Traffic ×; the configured offered rate and completed requests showed the effect. Free play uses source rates, saved runs use their profiles and setup, and Messages per dot sets how many requests one dot stands for, not the offered traffic.",
  "tutorials.ratesAndInputs.freePlayTitle": "Try the source in Free play",
  "tutorials.ratesAndInputs.freePlayGoal":
    "Go Live without selecting a simulation. Free play uses {client}’s Rate of 6 requests/s; observe {service} complete a request.",
  "tutorials.ratesAndInputs.freePlayDone": "Free play is running from the diagram’s source rates.",
  "tutorials.ratesAndInputs.offeredTitle": "Read offered demand",
  "tutorials.ratesAndInputs.offeredGoal":
    "Open {service} → Edit properties and read its capacity explanation. {run}’s 6/s × Traffic 3 is 18 offered requests/s, independently of the cumulative completed count.",
  "tutorials.ratesAndInputs.offeredDone": "Offered demand is eighteen requests/s in this configured run.",
  "tutorials.ratesAndInputs.scaleTitle": "Separate dots from traffic",
  "tutorials.ratesAndInputs.scaleGoal":
    "In the still-open Inputs panel set Messages per dot to 2. Each dot represents two requests; leave Traffic × at 3.",
  "tutorials.ratesAndInputs.scaleDone":
    "Messages per dot changes representation; Traffic × still controls the offered workload.",
  "tutorials.readANode.summaryV2":
    "Read selected-node vitals and distinguish waiting from work, then find a completion event. First try Rates and Inputs; about three minutes.",
  "tutorials.readANode.readoutGoalV2":
    "Select Order service and open Properties (double-click or F2). Its Live vitals stay in the dock; observe at least one completion.",
  "tutorials.readANode.readoutDoneV2": "The selected-node dock keeps Live readings visible without relying on hover.",
  "tutorials.readANode.eventsGoalV2":
    "Open More → Event log. Filter it to Order service and find a completion event. Events describe individual sampled messages, while vitals aggregate the run.",
  "tutorials.readANode.eventsDoneV2": "A completion event for Order service is present in the filtered log.",
  "tutorials.readANode.finishV2":
    "You read Order service’s vitals and found its completion event in the filtered log. Waiting consumes time without proving failure; these are model observations, not measurements of a production service.",
  "tutorials.readANode.interpretTitle": "Separate waiting from work",
  "tutorials.readANode.interpretGoal":
    "Expand Latency in the selected-node dock. Compare time waiting with time working; waiting is not a failure count. Pick one observation to explain, then choose Done.",
  "tutorials.readANode.interpretDone":
    "Latency separates queueing and caller waits from local work. Small samples do not establish a stable percentile.",
  "tutorials.capacity.summaryV2":
    "Find a configured bottleneck, apply its replica fix and verify the observed queue drains. First try Read a node; about three minutes.",
  "tutorials.capacity.overlayDoneV2":
    "Show capacity is a steady-state estimate from supplied assumptions. It is separate from both observed backlog and Architecture Checks.",
  "tutorials.capacity.fixGoalV2":
    "Read Apply fix in the bottleneck callout. Confirm it increases Payment worker replicas in the saved run’s setup, then apply it.",
  "tutorials.capacity.fixDoneV2":
    "The saved run now uses more Payment worker replicas. The estimate still depends on supplied processing assumptions.",
  "tutorials.capacity.finishV2":
    "You increased the saved run’s Payment worker replicas; the waiting queue drained in Live. Configured headroom is an estimate, so validate its assumptions and transient behavior before transferring it to a real system.",
  "tutorials.traceSlowmo.summaryV2":
    "Pause, step and finish one message’s journey, then return to Live. First try Read a node; about three minutes.",
  "tutorials.traceSlowmo.slowmoDoneV2":
    "Live is frozen while the journey replays. The camera follows initially; a manual pan can take ownership as Custom.",
  "tutorials.traceSlowmo.finishedGoalV2":
    "Press Play and watch the remaining journey finish. Live stays frozen underneath this replay.",
  "tutorials.traceSlowmo.finishV2":
    "You paused and stepped a message, then returned to Live at the held point. The camera can become Custom after a manual pan; one journey does not represent the whole workload.",
  "tutorials.traceSlowmo.pauseTitle": "Pause the replay",
  "tutorials.traceSlowmo.pauseGoal":
    "Choose Pause in the Live bar. Slow motion pauses its own replay clock; the underlying Live run is already frozen.",
  "tutorials.traceSlowmo.pauseDone": "The replay is paused, with Live still held.",
  "tutorials.traceSlowmo.hopTitle": "Step one hop",
  "tutorials.traceSlowmo.hopGoal":
    "Press Right arrow to step to the next hop. Space toggles playback; Left arrow steps back.",
  "tutorials.traceSlowmo.hopDone": "The replay clock advanced to a later hop while staying paused.",
  "tutorials.traceSlowmo.exitTitle": "Return to Live",
  "tutorials.traceSlowmo.exitGoal":
    "Press Escape to leave slow motion and return to the held Live run. Dismiss any readout and node selection with Escape first, then press Escape to return.",
  "tutorials.traceSlowmo.exitDone": "Slow motion released the run; Live resumes where it was held.",
  "tutorials.savedSimulations.summaryV2":
    "Run narrated retries, continue its paused note and interpret an end expectation. First try Trace in slow motion; about three minutes.",
  "tutorials.savedSimulations.expectationGoalV2":
    "Wait for the run to end (8× speed is optional). Read {client} goodput at the end: either met or failed is evidence of this run. This end expectation cannot decide while its note is paused.",
  "tutorials.savedSimulations.expectationDoneV2":
    "The end check decided whether any request completed successfully after the scripted payment failures and recovery.",
  "tutorials.savedSimulations.finishV2":
    "You continued a narrated retry run; its decided end expectation reported whether the client achieved goodput after recovery. Either result is evidence under these scripted assumptions, not a guarantee about every workload.",
  "tutorials.authorADrill.summaryV2":
    "Save a targeted slowdown at a known time and observe it process traffic. First try Make a repeatable experiment; about three minutes.",
  "tutorials.authorADrill.saveGoalV2":
    "Choose All simulations, then New simulation. In Timeline add Slow dependency. Confirm {db} is the target and time is 0 s. In Details set Stop after to 600 s to leave room for practice traffic, then Save.",
  "tutorials.authorADrill.saveDoneV2": "The saved Drill targets {db} with a slowdown at the start.",
  "tutorials.authorADrill.runGoalV2":
    "Close the panel, select your saved Drill, then More → Continuous traffic. Observe {db} slowed while requests still complete. To extend the experiment later, restore its Fault and compare.",
  "tutorials.authorADrill.runDoneV2":
    "The saved slowdown is active on {db} and at least one request completed under it.",
  "tutorials.authorADrill.finishV2":
    "You saved a slowdown targeted at {db} at time zero; the active Fault and completed traffic showed its effect. Restore and replay to compare recovery, keeping other assumptions fixed.",
  "tutorials.faults.summaryV2":
    "Try a first Fault: take one zone’s node down and restore only its outage. First try Saved simulations; about three minutes.",
  "tutorials.faults.finishV2":
    "You took one node down and restored its outage; its Live state showed the change. Slowdowns, errors and link cuts are separate experiments, and restoring an outage does not clear an additional slowdown.",
  "tutorials.resourceHeadroom.revisedTitle": "Read the revised explanation",
  "tutorials.resourceHeadroom.revisedGoal":
    "Reopen {worker} → Edit properties. Its explanation compares forty offered jobs/s with ten jobs/s of assumed capacity. CPU still binds per replica.",
  "tutorials.traceSlowmo.cameraTitle": "Take the camera",
  "tutorials.traceSlowmo.cameraGoal":
    "Pan the paused replay with a middle-button drag or Space+drag. Keyboard: focus a canvas node, then Shift+0 zooms to 100%. The view becomes Custom while the same message stays paused.",
  "tutorials.traceSlowmo.cameraDone":
    "A manual view change takes ownership from Following; the replay and its held Live run do not move in time.",
  "tutorials.savedSimulations.expectationLabelV2": "{client} goodput at the end",
  "tutorials.diagnostics.keyboardRoute":
    "Keyboard: focus the named node or connection, press Enter for its Live readout or F2 for Properties, then Tab to the named control.",
  "tutorials.scaleOnBacklog.title": "Scale workers for waiting jobs",
  "tutorials.scaleOnBacklog.summary":
    "Match Kafka lag to worker demand and lift a partition ceiling. Waiting jobs need consumers even when CPU is quiet; first complete Scale on busy threads.",
  "tutorials.scaleOnBacklog.signalTitle": "Inspect the lag signal",
  "tutorials.scaleOnBacklog.signalGoal":
    "Open Poster workers Properties → Simulation. Read KEDA’s Render requests / renders source, target 10 waiting jobs per worker, minimum 0 and maximum 6.",
  "tutorials.scaleOnBacklog.signalTip": "Read Target: 10 jobs per worker; Min: 0; Max: 6.",
  "tutorials.scaleOnBacklog.signalDone":
    "This controller reads one consumer group’s lag. CPU and cloud request metrics would answer different questions.",
  "tutorials.scaleOnBacklog.runTitle": "Run the waiting-job burst",
  "tutorials.scaleOnBacklog.runGoal":
    "Go Live and pick KEDA: render workers wake from zero in Simulations. Predict whether Starting means ready to consume.",
  "tutorials.scaleOnBacklog.runDone":
    "The public story sends the same 80 jobs with seed 7; narration will hold two real readings.",
  "tutorials.scaleOnBacklog.startingTitle": "Read Starting and Ready",
  "tutorials.scaleOnBacklog.startingGoal":
    "Read Poster workers at the paused note. Starting is 1 and Ready is 0: the requested worker cannot consume yet.",
  "tutorials.scaleOnBacklog.startingDone":
    "Starting records capacity still booting. The broker keeps the jobs until a consumer is ready.",
  "tutorials.scaleOnBacklog.readyDone":
    "Ready workers now process jobs. Maximum 6 is a bound, not six active consumers.",
  "tutorials.scaleOnBacklog.ceilingTitle": "Find the partition ceiling",
  "tutorials.scaleOnBacklog.ceilingGoal":
    "Read Render requests at the held note: backlog remains with three ready workers. Three partitions cap this group at three consumers despite maximum 6.",
  "tutorials.scaleOnBacklog.ceilingDone":
    "KEDA avoids idle consumers: replicas beyond the partition count cannot all consume this group.",
  "tutorials.scaleOnBacklog.partitionsTitle": "Raise partitions to six",
  "tutorials.scaleOnBacklog.partitionsGoal":
    "Open Render requests → Simulation and set Partitions to 6. This edit lifts the consumer ceiling; it does not prove the waiting jobs finished.",
  "tutorials.scaleOnBacklog.partitionsDone":
    "The diagram has six partitions. Replay the burst to measure work in a fresh run.",
  "tutorials.scaleOnBacklog.replayTitle": "Replay the same burst",
  "tutorials.scaleOnBacklog.replayGoal":
    "Press Restart in the Live controls to repeat KEDA: render workers wake from zero. The same 80 jobs and seed isolate the partition change.",
  "tutorials.scaleOnBacklog.replayDone":
    "A new run now uses six partitions; earlier completions cannot satisfy its expectations.",
  "tutorials.scaleOnBacklog.drainedTitle": "Read the completed burst",
  "tutorials.scaleOnBacklog.drainedGoal":
    "Continue both paused notes, then read the end expectations: all 80 posters rendered and lag is zero. Speed 8× is optional.",
  "tutorials.scaleOnBacklog.drainedDone":
    "The fresh run completed all 80 jobs and drained this group’s lag. More partitions enable concurrency; startup and processing still take time.",
  "tutorials.scaleOnBacklog.startNote":
    "One worker is Starting; none is Ready. Jobs remain at the broker while capacity boots.",
  "tutorials.scaleOnBacklog.ceilingNote":
    "Compare Ready workers, waiting jobs and the broker’s partition count. KEDA avoids idle consumers; maximum six alone does not remove a partition ceiling.",
  "tutorials.scaleOnBacklog.finish":
    "You raised partitions from three to six; a fresh seeded burst completed 80 jobs with zero lag. Which signal and partition count would describe your own waiting work?",
  "tutorials.scaleOnBacklog.example": "Explore both public autoscaling stories",
  "tutorials.whereTimeGoes.summaryV3":
    "Predict where Billing spends time, then compare waiting with working. Latency can rise while CPU looks healthy; first learn to read a Live node.",
  "tutorials.whereTimeGoes.predictTitleV3": "Predict where time will go",
  "tutorials.whereTimeGoes.predictGoalV3":
    "Billing calls a slow dependency. Predict whether waiting or local work will dominate, then choose Done to test your prediction.",
  "tutorials.whereTimeGoes.predictDoneV3":
    "You paused to make a prediction; Done does not measure its correctness. The seeded run supplies the evidence next.",
  "tutorials.whereTimeGoes.p95GoalV3":
    "Read Billing’s Live card and watch p95 exceed 1,050 ms during the slowdown. Keyboard: focus Billing and press Enter to open the same readout.",
  "tutorials.whereTimeGoes.p95DoneV3":
    "p50 is the median; p95 and p99 describe slower sampled requests. A small sample can miss rare tails, and these are not averages.",
  "tutorials.whereTimeGoes.breakdownGoalV3":
    "Open Billing’s Live readout, then click Latency to expand its breakdown. Keyboard: focus Billing, press Enter, Tab to Latency and press Enter; compare the wait and work totals before Done.",
  "tutorials.whereTimeGoes.finishV3":
    "You compared Billing’s latency breakdown; the seeded slowdown showed more time waiting than working. Would your prediction change with a different dependency or a larger sample?",
  "tutorials.threadsBlock.summaryV3":
    "Free a caller thread while its Request still waits for a reply. This protects concurrency when CPU is quiet; first complete Where the time goes.",
  "tutorials.threadsBlock.freeGoalV3":
    "Leave Live. Right-click the Decision service → Partner API Request, open Simulation and choose Free the thread while waiting. The reply is still required; keep the connection a Request.",
  "tutorials.threadsBlock.freeDoneV3":
    "Before: the Request held a caller thread. After: the Request still waits for a reply, using off-thread waiting; this is not a Message.",
  "tutorials.threadsBlock.rerunGoalV3":
    "Pick Free the thread while waiting in Simulations. Its saved setup explicitly supplies non-blocking Request waiting for the seeded comparison.",
  "tutorials.threadsBlock.resultDoneV3":
    "The fresh comparison completes Requests with zero waiting threads. Off-thread waiting does not make the partner respond sooner.",
  "tutorials.threadsBlock.finishV3":
    "You changed the Request’s waiting policy; the seeded comparison completed work with zero waiting threads. A non-blocking Request still needs its reply, whereas a Message does not.",
  "tutorials.timeoutsPools.summaryV3":
    "Compare a caller deadline, then a connection-pool bound in two phases. Both protect limited resources while a provider is slow; first complete A blocking call holds threads.",
  "tutorials.timeoutsPools.timeoutTitleV3": "Phase 1: set a 600 ms deadline",
  "tutorials.timeoutsPools.timeoutRunGoalV3":
    "Pick A 600 ms timeout in Simulations. Its saved setup supplies the same 600 ms deadline. The provider may continue late work after the caller stops waiting; read the timeout expectation after the slowdown.",
  "tutorials.timeoutsPools.timeoutRunDoneV3":
    "Phase 1: the caller stops waiting after 600 ms. The provider can keep doing late work; a timeout does not cancel it or prove payment failed.",
  "tutorials.timeoutsPools.poolTitleV3": "Phase 2: bound the connection pool",
  "tutorials.timeoutsPools.poolRunGoalV3":
    "Pick Threads freed while waiting for the pool. Its setup supplies the pool of 40 and off-thread waiting; the diagram retains your 600 ms deadline. Compare with the deadline-only run.",
  "tutorials.timeoutsPools.poolRunDoneV3":
    "Phase 2 keeps held connections within 40 and still observes timeouts and late work. Pool waiting, caller waiting and work already running at the provider are separate.",
  "tutorials.timeoutsPools.finishV3":
    "You set a 600 ms deadline and a pool of 40; seeded runs exposed timeouts while late provider work continued. Which resource would you protect, and how would you resolve an unknown payment outcome?",
  "tutorials.autoscaling.summaryV3":
    "Match a busy-thread signal to waiting Requests and inspect its bounds. Low CPU can hide exhausted caller threads; first complete A blocking call holds threads.",
  "tutorials.autoscaling.inspectTitleV3": "Read the controller bounds",
  "tutorials.autoscaling.inspectGoalV3":
    "Open Decision service → Properties → Simulation. Read HPA, CPU target 70% of request, minimum 4 and maximum 10; Advanced holds the metric selector.",
  "tutorials.autoscaling.inspectDoneV3":
    "The target is a utilization percentage, and 4–10 bounds the desired fleet. A vendor preset name alone does not guarantee the same controller semantics.",
  "tutorials.autoscaling.scaleGoalV3":
    "In Decision service → Simulation → Advanced, choose Busy threads. Read target 70% and minimum 4 / maximum 10; waiting threads contribute to this signal.",
  "tutorials.autoscaling.scaleDoneV3":
    "The diagram now uses Busy threads. The saved comparison already supplied that signal; changing the diagram is configuration evidence, not measured growth.",
  "tutorials.autoscaling.growGoalV3":
    "Read Decision service’s Live card and wait for Ready replicas to rise above four. Starting replicas are requested capacity and cannot serve until Ready.",
  "tutorials.autoscaling.growDoneV3":
    "The seeded busy-thread run grew ready capacity beyond four. Startup waiting separates a controller’s decision from capacity you can use.",
  "tutorials.autoscaling.finishV3":
    "You chose Busy threads; the saved run showed ready replicas grow beyond four while calls waited. For broker work, would group lag describe demand better than thread utilization?",
  "tutorials.scaleToZero.summaryV3":
    "Read zero ready replicas, then an instance starting for the morning rush. Sleeping saves idle capacity but new demand must wait; first complete Scale workers for waiting jobs.",
  "tutorials.scaleToZero.coldGoalV3":
    "Read the timetable API at the paused narration. Starting is above zero: this is a real fleet state, not a cold-start counter.",
  "tutorials.scaleToZero.coldDoneV3":
    "The pause holds fleet.starting while the instance boots. A warm minimum trades idle capacity for less startup waiting; instant-admission mode does not model this delay.",
  "tutorials.scaleToZero.finishV3":
    "You compared an idle API with morning demand; the held Starting readout exposed startup waiting. What warm minimum would justify its idle capacity cost for your callers?",
  "tutorials.backoffBudget.summaryV2":
    "Compare jitter alone with a cap on extra attempts under the same slowdown. Smoother retries can still overload a dependency; first complete A retry storm.",
  "tutorials.backoffBudget.jitterGoalV2":
    "Go Live and pick Jittered backoff. This saved setup supplies exponential backoff and full jitter, replacing the connection’s just-enabled budget for the first comparison.",
  "tutorials.backoffBudget.jitterExpectGoalV2":
    "Read the failed end expectation: Payments backlog < 100. Jitter alone still leaves work queued; expand the expectation details before comparing the budget run. Speed 8× is optional.",
  "tutorials.backoffBudget.compareGoalV2":
    "Read the end results beside the first run: jitter alone failed backlog < 100; the same seed with a 20% budget must pass backlog < 100 and Shop goodput ≥ 270/s.",
  "tutorials.backoffBudget.finishV2":
    "You configured backoff and a 20% retry budget; the same-seed runs separated smoother retries from bounded extra attempts. These outcomes depend on capacity, deadlines and retry safety, not jitter alone.",
  "tutorials.circuitBreaker.summaryV2":
    "Read Open, Testing and recovered calls in one seeded run. Failing fast gives abandoned work room to drain; first learn Backoff and a retry budget.",
  "tutorials.circuitBreaker.openGoalV2":
    "Read the Payments Request at the paused note: Open refuses ordinary calls immediately while existing provider work can drain.",
  "tutorials.circuitBreaker.testingGoalV2":
    "Read the Payments Request at the held note: Testing admits up to five probes, rather than ordinary traffic. Keep this note paused while reading.",
  "tutorials.circuitBreaker.closedGoalV2":
    "Continue the Testing note and read the Request after recovery. Closed admits ordinary calls again; a failed probe can reopen the breaker first.",
  "tutorials.circuitBreaker.continueTipV2": "Continue the held narration to observe the next real breaker state.",
  "tutorials.circuitBreaker.openNoteV2":
    "Open refuses ordinary calls immediately. Existing abandoned work can still run at Payments; this pause holds the real breaker state.",
  "tutorials.circuitBreaker.testingNoteV2":
    "Testing admits a small probe batch. Failed probes reopen the breaker; successful probes eventually restore normal admission.",
  "tutorials.circuitBreaker.recoveredTitleV2": "Check recovered goodput",
  "tutorials.circuitBreaker.recoveredGoalV2":
    "Read the end expectation: Shop goodput ≥ 270/s. Closed is an admission state; the completed run must also show useful work.",
  "tutorials.circuitBreaker.recoveredDoneV2":
    "The same seeded run passes its recovered goodput expectation after the breaker closes.",
  "tutorials.circuitBreaker.finishV2":
    "You enabled the breaker and read Open, Testing and Closed; recovered goodput showed useful calls resume. A breaker does not cancel abandoned work or add dependency capacity.",
  "tutorials.deadLetters.summaryV3":
    "Investigate a quarantined message, set three deliveries and verify a new run. Bounded attempts keep poison work from retrying forever; first learn message tracing.",
  "tutorials.deadLetters.poisonNoteV3":
    "A schema mismatch makes each ledger attempt fail. Investigate delivery attempts and the command queue’s configured limit.",
  "tutorials.deadLetters.investigateNoteV3":
    "Poison commands are quarantined. Use More → Trace a message → One that dead-lettered to investigate; DLQ replay is not available in Live Diagrams.",
  "tutorials.deadLetters.investigateTitleV3": "Investigate a dead letter",
  "tutorials.deadLetters.investigateGoalV3":
    "Open More → Trace a message → One that dead-lettered. Read the command queue’s failed deliveries and dead-letter outcome in the trace.",
  "tutorials.deadLetters.investigateDoneV3":
    "The trace ties quarantine to a real command delivery history; a growing counter alone cannot explain the failure.",
  "tutorials.deadLetters.maxDoneV3":
    "The diagram now allows three deliveries. Replay the poison experiment to verify this limit in a new trace.",
  "tutorials.deadLetters.rerunTitleV3": "Run poison again with three deliveries",
  "tutorials.deadLetters.rerunGoalV3":
    "Press Restart in the Live controls. This restarts Poison invoices with new messages and a three-delivery command limit; it does not replay the DLQ.",
  "tutorials.deadLetters.rerunDoneV3":
    "The new poison run uses the configured limit of three deliveries; the previous run’s dead letters do not prove it.",
  "tutorials.deadLetters.verifyTitleV3": "Verify the third delivery",
  "tutorials.deadLetters.verifyGoalV3":
    "Open More → Trace a message → One that dead-lettered again. Read a new command trace: it must dead-letter on delivery 3.",
  "tutorials.deadLetters.verifyDoneV3":
    "The fresh trace records the command queue giving up on delivery 3. A different queue or delivery count does not satisfy this comparison.",
  "tutorials.deadLetters.replayGoalV3":
    "Plan recovery: investigate the schema, repair the cause and make repeated handling safe before a controlled replay. Live Diagrams has no DLQ replay action; choose Done after reading.",
  "tutorials.deadLetters.finishV3":
    "You set three deliveries; a fresh command trace showed quarantine on delivery 3. DLQ replay is unavailable here, and real recovery needs a repaired cause and safe repeated handling.",
  "tutorials.retryStorm.waitGoalV2":
    "Read Checkout’s Request readout after the slowdown clears. Predict why healthy CPU can coexist with waiting requests: retries add attempts faster than useful work completes.",
  "tutorials.retryStorm.finishV2":
    "You ran three quick retries; the failed backlog expectation showed overload persisting after the slowdown. Failed counts attempts, so compare useful goodput before choosing a recovery policy.",
  "tutorials.rateLimit.rejectedDoneV2":
    "Rejected counts refused admission, including quota refusals that can produce 429 responses. Burst credit means an instantaneous count need not equal exactly ten.",
  "tutorials.rateLimit.finishV2":
    "You set 10 requests/s and sent 20 requests/s; Rejected showed excess admission refused. Burst credit permits short bursts, so an instantaneous count need not equal exactly ten.",
  "tutorials.sharedApiQuotas.runDoneV2":
    "Two model endpoints spend the same fictional project budget, measured in tokens/minute and requests/minute; these are teaching assumptions, not provider prices or current quotas.",
  "tutorials.sharedApiQuotas.finishV2":
    "You compared shared model tokens/minute and requests/minute with independent payments requests/second; rejection and completion readings showed each budget’s effect. The fictional numbers are assumptions you must replace for a real workload.",
  "tutorials.loadShedding.finishV2":
    "You bounded the API’s waiting queue; a fresh Shed delta showed excess work refused while accepted work continued. Ten waiting requests excludes work already in flight and does not promise zero failures.",
  "tutorials.healthChecks.finishV2":
    "You compared the same seeded outage with health checks off and on; surviving-zone work and bounded drops showed the routing effect. Remaining capacity still matters, and health checks do not replicate application state.",
  "tutorials.backlogLag.finishV4":
    "You added a consumer and watched its work complete and the backlog stay small. If Live went on, it also drained the jobs that had piled up. If Live said that the simulation restarted, those were gone, and the run shows only that the consumer keeps up.",
  "tutorials.scaleOnBacklog.continueTitle": "Continue startup",
  "tutorials.scaleOnBacklog.continueGoal":
    "Press the narration’s Continue to let the worker finish starting. The next note will hold the Ready reading.",
  "tutorials.scaleOnBacklog.continueDone":
    "The startup note is released; wait for the next held reading to inspect ready capacity.",
  "tutorials.scaleOnBacklog.readReadyTitle": "Read ready workers",
  "tutorials.scaleOnBacklog.readReadyGoal":
    "Read Poster workers at the held note: Ready is 3 and work has completed. Keep this note paused while comparing the broker.",
  "tutorials.scaleOnBacklog.selectTitle": "Open Poster workers Properties",
  "tutorials.scaleOnBacklog.selectGoal":
    "Double-click Poster workers to open Properties. Next, inspect its lag signal and controller bounds.",
  "tutorials.scaleOnBacklog.selectDone":
    "Poster workers is selected; its configured controller has the expected lag source and bounds.",
  "tutorials.autoscaling.selectTitleV3": "Open Decision service Properties",
  "tutorials.autoscaling.selectGoalV3":
    "Double-click Decision service to open Properties. Next, inspect the signal, target and bounds.",
  "tutorials.autoscaling.selectDoneV3":
    "Decision service is selected; the configured target and bounds match this experiment.",
  "tutorials.whereTimeGoes.runGoalV3":
    "Go Live, pick Slow Billing drill in Simulations and wait for the reading pause at 9 s. The held card will let you compare the sampled tail with waiting and work.",
  "tutorials.whereTimeGoes.runDoneV3":
    "The seeded slowdown is paused on a real reading. Compare Billing’s latency and waiting/work totals next.",
  "tutorials.trackSharing": "Share, present & work together",
  "tutorials.syllabus.blurbSharing": "Choose an audience and keep control of shared work.",
  "tutorials.sharing.extensionComplete": "Optional extension complete",
  "tutorials.sharing.optional": "Optional extension",
  "tutorials.sharing.optionalExplanation":
    "Chapter and whole-syllabus seals require only core lessons, which work offline. Collaboration and AI are optional extensions; local exercises need no account, external model or real partner.",
  "tutorials.sharing.unavailable":
    "This optional lesson is unavailable in this build. Core seals remain attainable offline.",
  "tutorials.sharing.demo":
    "Local demonstration: two isolated peers in this page. No person joins and no network connection is made. This does not certify a real collaboration session.",
  "tutorials.exportAudience.title": "Give someone the right artifact",
  "tutorials.exportAudience.summary":
    "Export a picture and a runnable story for different audiences. Match the artifact to the decision; first learn Present and saved simulations (four minutes).",
  "tutorials.exportAudience.svgTitle": "Export a scalable picture",
  "tutorials.exportAudience.svgGoal":
    "Open File → Export as → Image, open Options and choose SVG, then Export. A static picture explains structure but cannot replay traffic.",
  "tutorials.exportAudience.svgDone":
    "The SVG writer produced bytes from this diagram; opening a dialog alone would not export it.",
  "tutorials.exportAudience.pngTitle": "Export a PNG for a slide",
  "tutorials.exportAudience.pngGoal":
    "Open Image again and export PNG. Its pixels work in slide tools; SVG stays scalable. Both carry the title by default and omit editing handles.",
  "tutorials.exportAudience.pngDone": "PNG bytes were downloaded; a picture has no editable model or simulation.",
  "tutorials.exportAudience.htmlTitle": "Give a reader an offline replay",
  "tutorials.exportAudience.htmlGoal":
    "In File → Export as, choose Interactive HTML and Download with the saved simulations. Open the file in a browser to replay the story offline.",
  "tutorials.exportAudience.htmlDone":
    "The HTML writer completed a self-contained file with saved runs; no upload was required.",
  "tutorials.exportAudience.audienceTitle": "Choose who receives the file",
  "tutorials.exportAudience.audienceGoal":
    "Read and press Done: anyone with an unprotected HTML file can open it. Require a password encrypts it; share the password separately. Diagram JSON is editable. A recording captures one take; an embed needs a host. No publication is required here.",
  "tutorials.exportAudience.audienceDone": "Done records your audience decision, not an access-control test.",
  "tutorials.exportAudience.finish":
    "You exported SVG, PNG and a runnable HTML story; successful writers supplied the bytes. Choose editable JSON for coauthors and control who receives the file; a static picture cannot replay the model.",
  "tutorials.sharePresent.summaryV2":
    "Present a connected order story and choose its audience. Readability keeps a review on the architecture; first learn drawing and Live (two minutes).",
  "tutorials.sharePresent.presentGoalV2":
    "Choose Present and inspect the connected order story, title and annotations. Editing chrome disappears so the audience can read the diagram.",
  "tutorials.sharePresent.shareGoalV2":
    "Open File → Share and read the audience choices. Opening Share makes no public link and uploads no diagram; Interactive HTML can be handed to a reader as a file.",
  "tutorials.sharePresent.audienceTitle": "Read before handing it over",
  "tutorials.sharePresent.audienceGoal":
    "Read the choices, close Share and press Done. Anyone with a link can open it; a password protects its contents. Private disables links and AI, while local image and HTML exports remain available.",
  "tutorials.sharePresent.finishV2":
    "You presented a connected story and read the sharing choices before handing it over. The next lesson exports real artifacts; readability acknowledgment does not verify access control.",
  "tutorials.workTogether.title": "Know what your collaborator controls",
  "tutorials.workTogether.summary":
    "Try roles, shared edits, following and leaving with two isolated local peers. Editing differs from driving a run; first learn Present and saved simulations (five minutes, optional demonstration).",
  "tutorials.workTogether.joinTitle": "Start the local demonstration",
  "tutorials.workTogether.joinGoal":
    "Read the demonstration notice, then start its two isolated peers. The host owns roles; the second peer initially views only. Ordinary Edit together needs consent and configured transport; this exercise makes no connection.",
  "tutorials.workTogether.joinDone":
    "Two local collaboration sessions synchronized the fixture; no real partner joined.",
  "tutorials.workTogether.editTitle": "Compare viewing and editing",
  "tutorials.workTogether.editGoal":
    "Try roles and peer edit: the supplied edit is refused as a viewer, then Can edit is granted and the edit is retried. Observe the host receiving the permitted label change.",
  "tutorials.workTogether.editDone":
    "The viewer edit was refused; a signed editor grant allowed the peer change to converge.",
  "tutorials.workTogether.watchTitle": "Follow the host’s saved run",
  "tutorials.workTogether.watchGoal":
    "Choose Follow local run. The host drives a saved simulation and the peer follows it. This is separate from following the camera; editing permission does not give control of Live.",
  "tutorials.workTogether.watchDone": "The local follower received the saved run and processed its traffic.",
  "tutorials.workTogether.leaveTitle": "Leave and inspect the recovery copy",
  "tutorials.workTogether.leaveGoal":
    "Leave the local peers to stop following. Inspect the retained copy. This demonstration keeps it only in memory; ordinary rooms keep device recovery, and Save a copy is a deliberate separate action.",
  "tutorials.workTogether.leaveDone": "Both sessions left; the in-memory copy still contains the permitted peer edit.",
  "tutorials.workTogether.finish":
    "You tested a refused viewer edit, a permitted peer edit and a followed run, then left with an in-memory copy. This optional local demonstration does not certify a real two-person session.",
  "tutorials.workTogether.start": "Start local peers",
  "tutorials.workTogether.edit": "Try roles and peer edit",
  "tutorials.workTogether.watch": "Follow local run",
  "tutorials.workTogether.leave": "Leave local peers",
  "tutorials.workTogether.api": "Status API",
  "tutorials.workTogether.worker": "Status worker",
  "tutorials.workTogether.edited": "Reviewed status worker",
  "tutorials.workTogether.run": "Status checks",
  "tutorials.agentReview.title": "Keep control of an AI edit",
  "tutorials.agentReview.summary":
    "Review supplied public replies, Undo and Revert their changes. Review an agent edit like any other; first learn Properties and Undo (four minutes, optional extension). No model or account is used.",
  "tutorials.agentReview.openTitle": "Read the ways to use AI",
  "tutorials.agentReview.openGoal":
    "Open AI and read its supported paths, then press Done. The dock shows turns; Advanced accepts pasted replies. This lesson supplies public replies locally: send nothing to a chatbot and enter no API key.",
  "tutorials.agentReview.openDone": "Done acknowledges the explanation; no agent was contacted.",
  "tutorials.agentReview.applyTitle": "Apply the supplied worker reply",
  "tutorials.agentReview.applyGoal":
    "Open Advanced, paste supplied reply 1 from Read note into the reply box and choose Apply. Inspect the highlighted worker and connection; no external model runs.",
  "tutorials.agentReview.applyDone": "The reply parser and turn pipeline added the worker and connection as one edit.",
  "tutorials.agentReview.undoTitle": "Undo this change",
  "tutorials.agentReview.undoGoal":
    "In the first turn choose Undo this change. Confirm that worker and connection disappear; Undo belongs to the latest unchanged history step.",
  "tutorials.agentReview.undoDone": "Undo reversed the turn’s own history step and removed the worker.",
  "tutorials.agentReview.againTitle": "Apply the first reply again",
  "tutorials.agentReview.againGoal":
    "Paste supplied reply 1 into Advanced again and Apply. This creates the checkpoint to restore after another edit.",
  "tutorials.agentReview.againDone": "A new turn restored the worker checkpoint.",
  "tutorials.agentReview.renameTitle": "Review a second supplied turn",
  "tutorials.agentReview.renameGoal":
    "Paste supplied reply 2 and Apply. Inspect the changed label {name} before deciding whether to keep it.",
  "tutorials.agentReview.renameDone": "The second reply changed the label without adding another worker.",
  "tutorials.agentReview.revertTitle": "Revert to the worker checkpoint",
  "tutorials.agentReview.revertGoal":
    "On the turn that added the worker again, choose Revert to here. Confirm the original {name} label returns. Revert restores that snapshot as a new undoable edit.",
  "tutorials.agentReview.revertDone": "Revert restored the reviewed checkpoint and recorded a new turn.",
  "tutorials.agentReview.limitsTitle": "Keep the data boundary deliberate",
  "tutorials.agentReview.limitsGoal":
    "Read and press Done: Private blocks copied prompts and external agents; an explicitly allowed on-device model has different limits. Fixture turns run locally. Skill installation, downloads and sending context are outside this lesson.",
  "tutorials.agentReview.limitsDone": "No external agent or answer quality was tested.",
  "tutorials.agentReview.finish":
    "You applied public replies, inspected edits, used Undo and restored a checkpoint with Revert. These local turns teach review controls, not model quality or real-agent completion.",
  "tutorials.agentReview.reply1": "Supplied public reply 1",
  "tutorials.agentReview.reply2": "Supplied public reply 2",

  "tutorials.studies.checklist": "Milestone checklist",
  "tutorials.studyCheckout.summaryV2":
    "Keep checkout work under tenfold demand, preserve orders and respect a partner quota. Use load, persistence and pacing as three milestones; finish the waiting and resilience chapters first (20 minutes).",
  "tutorials.studyCheckout.rushGoalV2":
    "Milestone 1: handle 40 requests/s without checkout drops. Tenfold saves Traffic ×10 over a base 4/s; compare effective demand with the 100/s partner before changing replicas and replaying.",
  "tutorials.studyCheckout.rushHintV2":
    "Checklist: keep Traffic ×10; give checkout enough replicas; replay Tenfold; read processed, dropped and rejected together. Low traffic is not a capacity fix.",
  "tutorials.studyCheckout.rushDoneV2":
    "The seeded tenfold run processed checkout work with no drops; the saved load is still ×10.",
  "tutorials.studyCheckout.ordersGoalV2":
    "Milestone 2: keep the Request to {orders} and add a Message branch through a Kafka topic to a Java consumer. This illustrates an outbox path; database write and event publication are not atomic in this model.",
  "tutorials.studyCheckout.ordersHintV2":
    "Checklist: {checkout} → {orders} stays Request; {checkout} → topic is Message; topic → consumer is Message. Wiring is configuration, not durability proof.",
  "tutorials.studyCheckout.quotaGoalV2":
    "Milestone 3: pace {checkout} → Payments with a pool of one and replay {quotaRun}. This run keeps Traffic ×10 and replaces the partner quota with 10/s; compare successful calls and rejected calls.",
  "tutorials.studyCheckout.quotaHintV2":
    "Checklist: offered load is 40/s; the partner allows 10/s; keep the quota and traffic; change the caller pool, then replay. Do not solve refusal by disconnecting the partner.",
  "tutorials.studyCheckout.finishV2":
    "You raised checkout capacity, added an event path and paced partner calls; seeded completions, drops and refusals supplied the evidence. Compare those assumptions with the reference: atomic outbox persistence and production capacity still need independent verification.",
  "tutorials.studyCheckout.checklistV2":
    "1. Demand: 4/s ×10; checkout processes work without drops.\n2. Orders: Request to the database; Message through topic to consumer.\n3. Partner: saved 10/s quota, pool of one, successful work with bounded refusals.\nCompare the assumptions and counters with the optional reference, not its layout.",
  "tutorials.studyDispatch.summaryV2":
    "Size dispatch consumers against partition parallelism, then test a busier run. Separate effective fleet size from useful consumers; first complete partitions and backlog scaling (20 minutes).",
  "tutorials.studyDispatch.rushGoalV2":
    "Milestone 1: predict whether two partitions can keep up with {rushRun} at 15 pings/s. Raise dispatcher replicas to two, replay and inspect backlog plus processed work at the saved expectation.",
  "tutorials.studyDispatch.rushHintV2":
    "Checklist: {rushRun} offers 15/s instead of the document’s 20/s; inspect two effective replicas and two partitions, then read the backlog expectation and throughput.",
  "tutorials.studyDispatch.fixGoalV2":
    "Milestone 2: {partitionsRun} offers a new saved 30/s load. Give the dispatcher four replicas and the topic at least four partitions, then replay. An extra replica beyond the partition count cannot claim another partition.",
  "tutorials.studyDispatch.fixHintV2":
    "Checklist: four effective replicas; at least four effective partitions; run {partitionsRun}; read its own backlog threshold and useful work. Saved-run setup can replace document settings.",
  "tutorials.studyDispatch.finishV2":
    "You expanded the fleet and lifted its partition ceiling; each saved run’s backlog expectation and processed work showed the effect. Compare useful consumers and offered load with the reference; replicas alone do not guarantee throughput.",
  "tutorials.studyDispatch.checklistV2":
    "1. {rushRun}: saved 15/s, two replicas, two partitions, bounded backlog and processed work.\n2. {partitionsRun}: saved 30/s, four replicas, at least four partitions, its own backlog threshold.\nCompare assumptions and effective values with the optional reference.",
  "tutorials.studyPayments.summaryV2":
    "Declare safe retries, bound caller waiting and isolate poison disputes. Use three milestones with separate configuration and replay evidence; first complete waiting, breakers and dead letters (25 minutes).",
  "tutorials.studyPayments.safeTitleV2": "Declare safe retries",
  "tutorials.studyPayments.safeGoalV2":
    "Milestone 1: add a Message outbox and consumer, then declare the {psp} Request retry idempotent. This is a model declaration: it does not prove the real payment processor cannot double-charge.",
  "tutorials.studyPayments.safeHintV2":
    "Checklist: {payments} → outbox → consumer carries Messages; {psp} retries are idempotent. A real outbox needs atomic persistence and an actual deduplication contract.",
  "tutorials.studyPayments.brownoutGoalV2":
    "Milestone 2: set the {psp} caller deadline to 250 ms and enable its breaker, then run {brownoutRun}. The callee takes about 1000 ms; observe the breaker opening. Timeout ends the caller wait, not the callee’s work.",
  "tutorials.studyPayments.brownoutHintV2":
    "Checklist: effective caller deadline 1–250 ms; breaker enabled; same seeded brownout. Review waiting and failure evidence; do not claim the slow {psp} was cancelled.",
  "tutorials.studyPayments.poisonGoalV2":
    "Milestone 3: add an SQS dead-letter path from the outbox and mark that connection DLQ. Set the consumer failure rate to 1, replay {poisonRun} and inspect both dead-lettered and parked counts. Replay of parked messages is not available here.",
  "tutorials.studyPayments.poisonHintV2":
    "Checklist: distinct outbox and DLQ; DLQ connection marked; failing consumer; fresh poison run; both the outbox dead-letter count and DLQ processed count increase.",
  "tutorials.studyPayments.finishV2":
    "You declared idempotent retries, bounded caller waits and added a poison-message path; the brownout and parked-message counters supplied replay evidence. Compare the reference’s assumptions: this model proves neither atomic persistence nor freedom from double charges.",
  "tutorials.studyPayments.checklistV2":
    "1. Configure: Message outbox, consumer, idempotent {psp} retry declaration.\n2. Brownout: effective 250 ms deadline, open breaker, slow callee still works.\n3. Poison: marked DLQ path, failing consumer, dead-letter and parked counts.\nInvestigate parked messages outside this tool; no DLQ replay is offered.",
  "tutorials.studyFanout.summaryV2":
    "Pace three providers and isolate a failed channel with its own queues. Build one channel, repeat its checklist, then compare all three outcomes; first complete queues, quotas and dead letters (25 minutes).",
  "tutorials.studyFanout.limitsGoalV2":
    "Milestone 1: set a caller pool of one for Email, SMS and Push, then replay {limitsRun}. Each provider must process work with zero quota refusals; raising quotas or disconnecting a channel is not the experiment.",
  "tutorials.studyFanout.limitsHintV2":
    "Checklist per provider: pool of one; unchanged quota; processed work; zero rejected. SMS has the smallest quota, but evidence is required from all three channels.",
  "tutorials.studyFanout.queuesGoalV2":
    "Milestone 2: build the Email channel first: router → main queue → sender, plus a separate marked DLQ branch. Set maximum deliveries to two. Repeat for SMS and Push using their own queues; keep all three provider pools.",
  "tutorials.studyFanout.queuesHintV2":
    "Email / SMS / Push checklist: one main queue on that channel, its own distinct DLQ, Message connections, DLQ connection marked, delivery limit two. No queue is shared across channels.",
  "tutorials.studyFanout.outageGoalV2":
    "Milestone 3: replay {outageRun} and compare all three channels. SMS parks failed work and later processes again; Email and Push process during the outage without neighbour failures. Keep each provider within its quota.",
  "tutorials.studyFanout.outageHintV2":
    "Checklist: Email and Push during-outage expectations pass; no neighbour failures; SMS dead-lettered and DLQ processed both increase; all providers process work with zero refusals.",
  "tutorials.studyFanout.finishV2":
    "You paced every provider and added separate channel queues; all-channel throughput, refusals and SMS parking showed the outage’s reach. Compare the reference’s isolation assumptions and investigate parked SMS outside this tool; DLQ replay is not available here.",
  "tutorials.studyFanout.checklistV2":
    "Email: main queue → sender → provider; separate DLQ; delivery limit two; pool one.\nSMS: its own main queue, sender and DLQ; limit two; pool one; poison work parks.\nPush: its own main queue, sender and DLQ; limit two; pool one.\nReplay: every provider processes; Email and Push remain healthy during the {outageRun}.",
  "tutorials.studyRag.summaryV2":
    "Meet a sampled answer budget, approximate cache shares and survive reindexing. Separate these three milestones; first complete caller waiting and latency lessons (20 minutes). No AI editor or external model runs.",
  "tutorials.studyRag.budgetGoalV2":
    "Milestone 1: reduce {llm} latency to 1000 ms, then replay {questionsRun}. Keep the Request paths and sufficient deadlines; read p95 only alongside at least eight model completions and zero failures.",
  "tutorials.studyRag.budgetHintV2":
    "Checklist: Request topology intact; caller deadlines do not expire before the budget; p95 ≤2000 ms; at least eight model completions; zero failures. Model throughput is not answer quality.",
  "tutorials.studyRag.samplingGoalV2":
    "Milestone 2: add Redis with share 80%; set vector-search and model shares to 20% each. These are independent samples approximating cache hits, not correlated cache-aside misses. This step checks configuration; reindexing supplies replay evidence.",
  "tutorials.studyRag.samplingHintV2":
    "Checklist: Redis Request 80%; vector Request 20%; model Request 20%. A hit and both misses are not one correlated decision in this model.",
  "tutorials.studyRag.sampledReindexGoalV2":
    "Milestone 3: reduce vector-search latency to 50 ms and replay Reindex. Read the slow-search fault, p95 ≤2000 ms, at least two model completions, more cache completions than model work and zero downstream failures.",
  "tutorials.studyRag.sampledReindexHintV2":
    "Checklist: keep the configured shares and Request paths; minimum throughput makes p95 meaningful; cache work exceeds model work; failures stay zero. These are model estimates, not production measurements.",
  "tutorials.studyRag.sampledFinishV2":
    "You changed the answer budget, independent cache shares and vector latency; sampled p95, useful work and failure counters supplied evidence. Compare the reference’s assumptions: this models throughput and latency, not answer quality, correlated cache behavior or the AI editor.",
  "tutorials.studyRag.checklistV2":
    "1. Budget: intact Requests, p95 ≤2000 ms, at least eight model completions, no failures.\n2. Approximate cache: Redis 80%, vector and model 20% independently.\n3. Reindex: vector 50 ms before ×5 slowdown, minimum model work, more cache work, zero failures.\nReview sample size and assumptions before transferring the result.",
  "tutorials.studyCells.summaryV2":
    "Contain a cell failure, then evacuate a region with useful spare capacity. Read the map before close-up evidence; first complete boundaries, health checks and faults (25 minutes).",
  "tutorials.studyCells.splitGoalV2":
    "Milestone 1: put {booking} alone in one boundary, then connect a Java neighbour to East and put it in a different boundary. Read the map: boundaries describe cells; zoomed-out chips and trouble pills guide you back to close-up properties.",
  "tutorials.studyCells.splitHintV2":
    "Checklist: two distinct boundaries; {booking} in cell A; Java service in cell B; both Requests from East. Use Fit view for the map, select a chip to navigate, then inspect the service close up.",
  "tutorials.studyCells.deployGoalV2":
    "Milestone 2: replay {deployRun}. Inspect {booking} failures in cell A, then useful processed work with zero failures in cell B. A disconnected healthy neighbour supplies no isolation evidence.",
  "tutorials.studyCells.deployHintV2":
    "Checklist: cell A actually fails; cell B actually processes at least five with zero failures; both stay connected to East. Trouble pills help find the affected cell; counters prove the outcome.",
  "tutorials.studyCells.evacuateGoalV2":
    "Milestone 3: add a second regional load balancer from {global}, connect a Go backup and put it in its own cell boundary. Replay {evacuateRun}: inspect East down and at least ten backup completions with no backup drops or failures.",
  "tutorials.studyCells.evacuateHintV2":
    "Checklist: Global → spare region → backup are Requests; backup belongs to a distinct cell; East is down; spare processes work without drops or failures. Check the spare’s close-up counters, not just its green map chip.",
  "tutorials.studyCells.finishV2":
    "You separated cells and added a spare region; failing-cell evidence, healthy-neighbour throughput and backup completions showed containment and evacuation. Compare the reference’s spare-capacity assumptions: this model does not prove real regional independence or recovery readiness.",
  "tutorials.studyCells.checklistV2":
    "1. Map: separate cell A and cell B boundaries, both reached from East.\n2. Bad deploy: A fails; B processes useful work without failures.\n3. Evacuation: a distinct spare-region cell processes work while East is down, with no backup drops or failures.\nCompare counters and capacity assumptions with the optional reference.",
  "tutorials.syllabus.overallV2": "{done} of {total} core lessons · {seals} of {totalSeals} seals",
  "tutorials.syllabus.coreCriterion": "Finish all {count} core lessons. Optional extensions do not block this seal.",

  "tutorials.agentReview.contextTitle": "Copy the public practice context",
  "tutorials.agentReview.contextGoal":
    "Select Status API, open Advanced and choose Copy prompt. Copy prompt includes the whole practice diagram, regardless of selection. It goes only to your clipboard: paste nothing into a chatbot. Next you will apply the locally supplied reply.",
  "tutorials.agentReview.contextDone":
    "The clipboard writer succeeded for the public practice diagram; no model received it.",

  "tutorials.sharePresentAudience.title": "Present a story and choose its audience",
  "tutorials.caching.traffic": "Product requests",
  "tutorials.caching.example": "Explore the cache comparison",
  "tutorials.caching.openExpiry": "Open When an item expires.",
  "tutorials.caching.openRule": "Open the rule.",
  "tutorials.caching.openRules": "Open Cache rules.",
  "tutorials.caching.editProperties": "Open Edit properties.",
  "tutorials.caching.selectEdge": "Select the edge cache and open Properties.",
  "tutorials.caching.runTitle": "Run the requests",
  "tutorials.caching.runGoal": "Go Live, then choose Product requests in Simulations.",
  "tutorials.caching.runDone": "The same seeded traffic makes the comparisons repeatable.",
  "tutorials.cdnCache.title": "Cache at the edge",
  "tutorials.cdnCache.summary":
    "Keep copies near readers and watch fewer requests reach the origin. Start here if caching is new to you; knowing how to open Properties is enough.",
  "tutorials.cdnCache.introTitle": "What is a cache?",
  "tutorials.cdnCache.introGoal":
    "A cache keeps a copy of a reply. A hit answers from that copy; a miss asks the original service, called the origin. This edge cache sits between readers and Product API. Read this, then choose Done.",
  "tutorials.cdnCache.introDone":
    "Copies reduce origin work, but they can become old. Keep for (TTL) is how long a copy stays fresh.",
  "tutorials.cdnCache.ruleTitle": "Add a cache rule",
  "tutorials.cdnCache.ruleGoal":
    "Right-click Edge CDN, then Simulation → Add cache rules. Keep the offered GET product-path rule. It stores replies for five minutes; other addresses pass through.",
  "tutorials.cdnCache.ruleDone":
    "The rule selects cacheable requests by method and address. It does not make every request a hit.",
  "tutorials.cdnCache.offloadTitle": "Read the hit chip",
  "tutorials.cdnCache.offloadGoal":
    "Watch the % hits chip on Edge CDN. Since this step began, at least half of cacheable requests must hit, and Product API must process fewer requests than the edge.",
  "tutorials.cdnCache.offloadDone":
    "Fresh traffic showed the effect: hits answered here and fewer requests reached the origin.",
  "tutorials.cdnCache.finish":
    "You added a cache rule; the hit ratio and origin counts showed less origin work. A hit can return older data: what freshness would your readers accept?",
  "tutorials.cdnCache.guidance":
    "Create a Drill: Live → More → Simulations → New simulation → Timeline → Add step → Cold cache. Compare examples: Examples → search “cache” → Cache stampede or Black Friday commerce.",
  "tutorials.derivedHitRatio.title": "Where the hit ratio comes from",
  "tutorials.derivedHitRatio.summary":
    "Predict how fewer requests and a longer freshness period change hits. Try Cache at the edge first; the ratio is calculated, never a slider.",
  "tutorials.derivedHitRatio.predictTitle": "Make a prediction",
  "tutorials.derivedHitRatio.predictGoal":
    "Twenty equally popular items stay fresh for one second. If fewer readers request them, will copies be reused more or less often? Decide, then choose Done.",
  "tutorials.derivedHitRatio.predictDone":
    "Fewer requests usually mean fewer reuses before expiry. A longer TTL gives a copy more time to earn hits.",
  "tutorials.derivedHitRatio.trafficTitle": "Lower Traffic ×",
  "tutorials.derivedHitRatio.trafficGoal":
    "Open Inputs and lower Traffic × to 0.2. Use [Home], then [→] twice on its slider. The explanation row recalculates from 40 requests/s.",
  "tutorials.derivedHitRatio.trafficDone":
    "The offered rate fell. Expected hits fell too because each item is requested less often before expiry.",
  "tutorials.derivedHitRatio.openInputs": "Open Inputs to read the cache explanation.",
  "tutorials.derivedHitRatio.ttlTitle": "Keep copies longer",
  "tutorials.derivedHitRatio.ttlGoal":
    "Close Inputs. In Edge CDN's Edit properties → Cache rules, open the product rule and choose Keep for 1 min (TTL). Keep Traffic × at 0.2.",
  "tutorials.derivedHitRatio.ttlDone":
    "You changed freshness, not demand. The same 40 requests/s now reuse copies for longer.",
  "tutorials.derivedHitRatio.explainTitle": "Read the explanation row",
  "tutorials.derivedHitRatio.explainGoal":
    "Open Inputs again. Read the cache row: requests/s, Keep for, item count and popularity explain Expected hits and the rate reaching Product API. Then choose Done.",
  "tutorials.derivedHitRatio.explainDone":
    "Expected is a model estimate. Live measures sampled requests, so a short run can differ.",
  "tutorials.derivedHitRatio.finish":
    "You lowered demand and raised the TTL; Inputs explained the expected hit ratio. More hits trade freshness for reuse, and popularity matters too.",
  "tutorials.cacheLatency.title": "Faster at p95?",
  "tutorials.cacheLatency.summary":
    "Compare the readers' slow tail with caching and Don't store. After Cache at the edge, learn why fewer origin requests need not improve p95.",
  "tutorials.cacheLatency.cachedTitle": "Read the cached p95",
  "tutorials.cacheLatency.cachedGoal":
    "Open Product readers' Live readout. Most requests hit, yet more than 5% still miss. Wait for 200 edge completions and read the readers' p95, including the origin round trip.",
  "tutorials.cacheLatency.cachedDone":
    "The source's p95 is still a miss. A high hit ratio alone does not remove the slowest 5% of replies.",
  "tutorials.cacheLatency.noStoreTitle": "Try Don't store",
  "tutorials.cacheLatency.noStoreGoal":
    "In Edge CDN's Edit properties → Cache rules, open the product rule and turn on Don't store. The same requests will all reach Product API.",
  "tutorials.cacheLatency.noStoreDone": "The active rule now passes requests to the origin without storing replies.",
  "tutorials.cacheLatency.uncachedTitle": "Compare without copies",
  "tutorials.cacheLatency.uncachedGoal":
    "Open Product readers' readout after the restart. After 200 completions, p95 still includes the origin trip, while offload is zero.",
  "tutorials.cacheLatency.uncachedDone":
    "Both p95 readings include misses. Caching saved origin work even though the tail stayed slow.",
  "tutorials.cacheLatency.interpretTitle": "Why the tail stayed slow",
  "tutorials.cacheLatency.interpretGoal":
    "Until more than 95% of requests hit, the 95th percentile can still be a miss. Cache-local hit latency is different from the source's end-to-end p95. Read this, then choose Done.",
  "tutorials.cacheLatency.interpretDone":
    "These are sampled model estimates; a percentile also needs enough completed requests.",
  "tutorials.cacheLatency.finish":
    "You compared the source's p95 with copies and with Don't store; both retained the miss tail. Offload and tail latency answer different questions.",
  "tutorials.cacheStampede.title": "A cache stampede",
  "tutorials.cacheStampede.summary":
    "Watch many requests fetch one expired item, apply One fetch per item and replay. Try Cache at the edge first; this uses the public same-seed comparison.",
  "tutorials.cacheStampede.runTitle": "Open the expiry comparison",
  "tutorials.cacheStampede.runGoal":
    "Go Live and choose TTL only. One launch item expires every five seconds while a four-thread Product API serves it.",
  "tutorials.cacheStampede.runDone":
    "The public example starts warm. Expiry, rather than a cold start, creates the herd.",
  "tutorials.cacheStampede.herdTitle": "Watch the lightning pill",
  "tutorials.cacheStampede.herdGoal":
    "Watch the ⚡ pill on the origin connection and Stampede on the hit chip. Several fetches in flight for one item mean readers are asking for the same copy at once.",
  "tutorials.cacheStampede.herdDone": "The herd adds duplicate origin work; queuing can make the next expiry worse.",
  "tutorials.cacheStampede.fixTitle": "Allow one fetch per item",
  "tutorials.cacheStampede.fixGoal":
    "In the trouble callout, choose One fetch per item (Apply). Other readers wait for that single fetch; the action edits TTL only, leaving the example's other comparisons intact.",
  "tutorials.cacheStampede.fixDone":
    "The active rule now shares a fetch among waiting readers. The existing run is not the result: replay it.",
  "tutorials.cacheStampede.replayTitle": "Replay and read the outcomes",
  "tutorials.cacheStampede.replayGoal":
    "Restart TTL only with the same seed. You may use 4× speed. Read all three expectation chips at the end: one-item fetches, origin backlog and readers' p95 must pass.",
  "tutorials.cacheStampede.replayDone":
    "All three outcomes passed on the replay: the herd stopped without adding origin threads.",
  "tutorials.cacheStampede.finish":
    "You applied one fetch per item (request coalescing); the replay's outcomes showed a bounded herd and backlog. Waiting readers still wait for freshness, so what could a stale copy change?",
  "tutorials.staleRefresh.title": "Serve stale while refreshing",
  "tutorials.staleRefresh.summary":
    "Keep answering from an expired copy while one background fetch refreshes it. After A cache stampede, compare expiry waits with a stale window.",
  "tutorials.staleRefresh.expiryTitle": "See the expiry waits",
  "tutorials.staleRefresh.expiryGoal":
    "Read Edge CDN's hits. This exercise has one item, a one-second TTL and One fetch per item already on. Misses and waiting readers still appear when it expires.",
  "tutorials.staleRefresh.expiryDone":
    "One fetch protects the origin, but waiting readers cannot use the expired reply yet.",
  "tutorials.staleRefresh.windowTitle": "Add a stale window",
  "tutorials.staleRefresh.windowGoal":
    "Open Edge CDN's Edit properties → Cache rules → product rule → When an item expires. Set Serve stale for to 10 s.",
  "tutorials.staleRefresh.windowDone":
    "The expired copy may now answer during the stale window while one background fetch updates it.",
  "tutorials.staleRefresh.refreshTitle": "Watch expiry misses vanish",
  "tutorials.staleRefresh.refreshGoal":
    "Restart and read the hit chip after at least five seconds of traffic. Almost every request now hits, including stale hits; no item has more than one fetch in flight.",
  "tutorials.staleRefresh.refreshDone":
    "Expiry no longer makes readers wait in this run. Background origin work still happens.",
  "tutorials.staleRefresh.finish":
    "You added a stale window (stale-while-revalidate); the hit ratio showed expiry waits disappear. Product readers may receive old data, and refresh failures can outlast the window.",
  "tutorials.coldCache.title": "A deploy empties the cache",
  "tutorials.coldCache.summary":
    "Author a Cold cache Drill, watch the origin surge, then keep stale copies with a soft purge. After Serve stale while refreshing, learn why a deploy can overwhelm a healthy origin.",
  "tutorials.coldCache.drillName": "Deploy comparison",
  "tutorials.coldCache.liveGoal":
    "Go Live and choose Serve stale while refreshing. Both rules have stale copies available. You will author a separate ten-second Drill.",
  "tutorials.coldCache.liveDone": "A warm cache keeps most demand away from the four-thread origin.",
  "tutorials.coldCache.authorTitle": "Author a Cold cache Drill",
  "tutorials.coldCache.authorGoal":
    "Open More → Simulations, return to the list and choose New. In Timeline add Cold cache at 0 s on Edge CDN, keeping Empty the cache. Set Details → Stop after to 10 s and Save.",
  "tutorials.coldCache.authorDone":
    "The saved Drill contains a hard purge on the edge at the start. Saving alone has not run it.",
  "tutorials.coldCache.openEditor": "Open More → Simulations to edit the Drill.",
  "tutorials.coldCache.faultTip":
    "Fault → Empty the cache and Soft purge offer the same purge modes for a one-off experiment.",
  "tutorials.coldCache.surgeTitle": "Watch the origin surge",
  "tutorials.coldCache.surgeGoal":
    "Close Simulations, select your new run and turn on Continuous traffic in More. Watch Product API's backlog grow past 50: the hard purge removed even the stale copies.",
  "tutorials.coldCache.surgeDone": "The origin was healthy, but refilling a cold cache overwhelmed its four threads.",
  "tutorials.coldCache.softTitle": "Keep copies with a soft purge",
  "tutorials.coldCache.softGoal":
    "Open More → Simulations. In your Drill's Timeline, change the Cold cache step from Empty the cache to Soft purge, then Save. Keep its target and 0 s time.",
  "tutorials.coldCache.softDone": "Soft purge expires copies but keeps them available during their stale windows.",
  "tutorials.coldCache.resultTitle": "Replay the soft purge",
  "tutorials.coldCache.resultGoal":
    "Close Simulations and Restart with traffic running. After nine seconds, the origin backlog must be below 50 while the edge keeps answering.",
  "tutorials.coldCache.resultDone": "The same demand now fits: stale copies served readers while the origin refreshed.",
  "tutorials.coldCache.finish":
    "You authored a cold-cache Drill and replaced its hard purge with a soft purge; origin backlog showed the difference. Soft purge needs stale copies and a stale window, so it cannot rescue a cache that has never been filled.",
  "tutorials.caching.editHint":
    "Select the edge cache and press [F2]. Open Edit properties, Cache rules, then the named rule. Use [Tab] to reach its field and [Space] for a checkbox.",
  "tutorials.caching.menuHint":
    "Focus the edge cache, press [Shift]+[F10], then choose Simulation → Add cache rules. [Esc] closes a menu without changing the diagram.",
  "tutorials.caching.replayHint":
    "Use the Simulations picker to choose the named comparison. [Tab] reaches Restart; [Space] activates it. A new run uses the same seed.",
  "tutorials.cacheLatency.restartTitle": "Replay without storing",
  "tutorials.cacheLatency.restartGoal":
    "Restart with the same seed so earlier cached requests leave the latency window. Keep the active rule on Don't store.",
  "tutorials.cdnCache.offloadHint":
    "A hit answers at the edge. Compare completed requests here with Product API: reusing copies keeps work away from the origin.",
  "planning.endpointEdit": "Edit endpoints",
  "planning.endpointChoose": "Endpoint",
  "planning.endpointNew": "Add a new endpoint",
  "planning.endpointSave": "Save endpoint",
  "planning.endpointReset": "Discard changes",
  "planning.endpointRemove": "Remove endpoint",
  "planning.endpointConfirm": "Confirm removal",
  "planning.endpointUses":
    "{count, plural, one {# connection uses this endpoint.} other {# connections use this endpoint.}} Changes keep those connections. Retarget them before removing the endpoint.",
  "planning.endpointHint":
    "Blank duration and error fields use the API defaults. API limits still apply. Set concurrent calls to 0 to reject every call.",
  "planning.endpointRateLocked":
    "The preset supplies the rate or the quota list is full. Existing limits will stay in place.",
  "planning.endpointBlocked":
    "Check the API settings and any simulations that replace the endpoint list before editing.",
  "planning.endpointStale": "The diagram changed. Reopen the editor to see the latest endpoints.",
  "planning.endpointDeclined": "Couldn’t save this change. Check the API settings and try again.",
  "planning.endpointPathProblem":
    "Start with /. Use a whole segment for each parameter, such as /orders/ followed by a name in braces. Leave out spaces, queries and fragments.",
  "planning.endpointDuplicate":
    "This method and path already exist. Changing a parameter name still matches the same path.",
  "planning.endpointLatencyProblem": "Enter a duration from 0 to 600,000 ms.",
  "planning.endpointConcurrencyProblem": "Enter a concurrent call limit from 0 to 1 trillion.",
  "planning.endpointErrorsProblem": "Enter an error percentage from 0 to 100.",
  "planning.endpointRateProblem": "Enter a local request rate from 0.000001 to 1 trillion per second.",
  "planning.endpointImportTitle": "Import endpoints from OpenAPI",
  "planning.endpointImportHint":
    "Choose operations to add to this API. Only methods and paths are saved. Server base paths are omitted and references are never opened. Existing endpoints and connections stay unchanged.",
  "planning.endpointImportApply": "{count, plural, =0 {Add endpoints} one {Add # endpoint} other {Add # endpoints}}",
  "planning.endpointImportCounts":
    "{count, number} selected · {available, plural, one {# slot available} other {# slots available}}",
  "planning.endpointImportSuccess":
    "{count, plural, one {# endpoint added} other {# endpoints added}}. Select a Request to choose its target endpoint.",
  "planning.endpointImportDuplicate": "Skipped a duplicate endpoint",
  "planning.endpointImportDeclined": "Couldn’t add endpoints. Check the API settings and try again.",
  "planning.endpointImportBlocked":
    "Check the API settings. Import needs a valid endpoint list that saved simulations don’t replace.",
  "planning.endpointImportFull": "This API already has 500 endpoints.",
  "planning.sampleTrafficTitle": "Sample traffic from OpenAPI",
  "planning.sampleTrafficHint":
    "Choose operations from a local file. Replace path parameters with example values. Server prefixes are omitted. No requests are sent. Existing connections and routing rules decide where traffic goes.",
  "planning.sampleTrafficChoose": "{count, plural, one {Choose one operation.} other {Choose up to # operations.}}",
  "planning.sampleTrafficFirst":
    "These rates replace the source’s usual rate in free play. Saved traffic profiles split their own totals across the mix.",
  "planning.sampleTrafficRates":
    "These rates add to the existing mix in free play. Saved traffic profiles split their own totals across the mix.",
  "planning.sampleTrafficShares":
    "Enter each new route’s percentage. Existing routes divide the rest in their current proportions.",
  "planning.sampleTrafficPath": "Example path",
  "planning.sampleTrafficPathFor": "Example path for {operation}",
  "planning.sampleTrafficRate": "Requests per second",
  "planning.sampleTrafficPercent": "Share (%)",
  "planning.sampleTrafficAmount": "Enter a positive amount for {operation}.",
  "planning.sampleTrafficBadPath":
    "For {operation}, replace each parameter with one path segment. Keep the rest of the path unchanged.",
  "planning.sampleTrafficDuplicate": "The example for {operation} is already in this mix or selection.",
  "planning.sampleTrafficAmbiguous":
    "Several routes match {operation}. Choose an existing route in the traffic mix instead.",
  "planning.sampleTrafficRepeated": "Skipped a duplicate operation",
  "planning.sampleTrafficShareLimit":
    "Leave some traffic for the existing routes. New shares must total less than 100%.",
  "planning.sampleTrafficRateLimit": "The combined rate exceeds 10,000,000 requests per second.",
  "planning.sampleTrafficFull":
    "No room for more traffic. Each source can have 64 routes and each diagram can have 4,096 mix entries, including saved overrides.",
  "planning.sampleTrafficRouteLimit": "The diagram can have up to 500 request routes. Select fewer new addresses.",
  "planning.sampleTrafficDeclined": "Couldn’t update the traffic mix. Check the source and try again.",
  "planning.sampleTrafficRateSummary":
    "New total of {rate, number} requests/s. {count, plural, =0 {All selected routes are new.} one {Reuses # existing route.} other {Reuses # existing routes.}}",
  "planning.sampleTrafficShareSummary":
    "Existing mix keeps {share, number}%. {count, plural, =0 {All selected routes are new.} one {Reuses # existing route.} other {Reuses # existing routes.}}",
  "planning.sampleTrafficApply":
    "{count, plural, =0 {Add to mix} one {Add # route to mix} other {Add # routes to mix}}",
  "planning.sampleTrafficSuccess":
    "{count, plural, one {# route added to traffic mix} other {# routes added to traffic mix}}",
  "planning.openApiTitle": "Import OpenAPI",
  "planning.openApiHint":
    "Choose a local OpenAPI 3.0 or 3.1 file. Rules use methods, paths and operation IDs. Server base paths are omitted. No references are fetched.",
  "planning.openApiFile": "JSON or YAML file (up to 5 MiB)",
  "planning.openApiTarget": "Send selected operations to",
  "planning.openApiChoose": "Choose a connection",
  "planning.openApiOperations": "Operations",
  "planning.openApiApply": "{count, plural, =0 {Add rules} one {Add # rule} other {Add # rules}}",
  "planning.openApiCounts":
    "{count, number} selected · {available, plural, one {room for # rule} other {room for # rules}}",
  "planning.openApiOrder":
    "New rules follow existing rules. Literal paths come first, then templates with fewer parameters. The first match wins.",
  "planning.openApiStale": "The diagram changed. Close this preview and import the file again.",
  "planning.openApiError": "Couldn’t read this file. Choose it again or try another file.",
  "planning.openApiReading": "Reading operations…",
  "planning.openApiNone": "No inline operations found.",
  "planning.openApiMore": "{count, plural, one {# more entry skipped} other {# more entries skipped}}",
  "planning.openApiLarge": "Choose a file no larger than 5 MiB.",
  "planning.openApiYamlBudget":
    "This YAML file is too complex. Reduce the number of fields, nesting levels or aliases.",
  "planning.openApiYaml":
    "Use one YAML document with unique keys and no custom tags. Reduce nesting or aliases in large files.",
  "planning.openApiJson": "This file is not valid JSON.",
  "planning.openApiVersion": "Choose an OpenAPI 3.0 or 3.1 file.",
  "planning.openApiPaths": "The file needs a paths object.",
  "planning.openApiLimit": "Choose a file with at most 500 operations, including skipped entries.",
  "planning.openApiRef": "Skipped a reference",
  "planning.openApiPath": "Skipped an unsupported path",
  "planning.openApiMethod": "Skipped an unsupported method",
  "planning.openApiOperation": "Skipped an invalid operation or operation ID",
  "planning.openApiDuplicate": "Skipped a duplicate rule",
  "planning.openApiClear": "Clear selection",
  "planning.openApiAll": "Select all",
  "planning.openApiFirst": "Select first {count, number}",
  "planning.openApiShadow": "Rule {rule, number} already matches. Move the new rule above it to use it.",
  "planning.openApiDeclined": "The rules could not be added. Check the connection and the diagram’s rule limit.",
  "planning.openApiDiagramFull": "The diagram already has 4,096 rules, including simulation overrides.",
  "planning.openApiEntries":
    "Choose a smaller file with at most 4,000 path and operation fields, including extensions.",
  "planning.openApiFull": "This table already has 256 rules.",
  "planning.openApiSuccess": "{count, plural, one {# route rule added} other {# route rules added}}",
  // Stencil education ("About" section in the node inspector and Stencils drawer, plus the one-line `does` summary
  // on library tiles, edit-mode hover cards and Add rail tooltips). Plain technical prose; no ICU placeholders.
  "inspector.about": "About",
  "stencil.education.doesHeading": "What it does",
  "stencil.education.limitsHeading": "What limits it",
  "stencil.education.fixHeading": "How to fix problems",
  "stencil.education.genericService.does":
    "Runs application code that handles incoming requests or messages and forwards results downstream.",
  "stencil.education.genericService.limits":
    "Throughput is bounded by replicas, concurrency per replica and latency (default: 1 replica × 4 slots / 250 ms = 16/s), plus any CPU/memory limits, queue cap and failure rate. Waiting on slow synchronous calls also holds caller slots.",
  "stencil.education.genericService.fix":
    "Add replicas, enable autoscaling, raise concurrency or reduce latency. If slow downstream calls hold slots, cache hot reads or add caller timeouts, queue caps or a circuit breaker.",
  "stencil.education.awsApiGateway.does":
    "Fronts HTTP and REST APIs, routing requests to backend services or functions by path and method.",
  "stencil.education.awsApiGateway.limits":
    "Bounded by its account rate quota (default preset: 10,000 req/s with 5,000 burst; excess requests are rejected), any per-endpoint quotas and transit latency (default 60 ms). Without quotas, concurrency is unlimited.",
  "stencil.education.awsApiGateway.fix":
    "Raise the configured quota or burst where your account allows, put a cache in front of hot GET routes or cut caller retries. Use route tables to split traffic across backends.",
  "stencil.education.f5Bigip.does":
    "Distributes incoming requests across backend services and skips down targets when health checks are enabled.",
  "stencil.education.f5Bigip.limits":
    "Bounded by its size preset throughput (Gbps and message size per active unit), HA mode (standalone, active-standby or active-active replicas), failover delay and transit latency. iRules and delayed probe detection are not simulated.",
  "stencil.education.f5Bigip.fix":
    "Pick a larger size preset or switch HA to active-active when the appliance saturates. If backend services are the bottleneck, scale those services instead.",
  "stencil.education.awsSqs.does":
    "Buffers work in a point-to-point queue so competing consumers each process one copy of a message.",
  "stencil.education.awsSqs.limits":
    "Drain rate is bounded by downstream consumer capacity. Failed deliveries wait for the redelivery delay (default 30 s) and retry indefinitely until a dead-letter route is connected (then 5 deliveries by default).",
  "stencil.education.awsSqs.fix":
    "Scale out consumers or reduce their latency to clear backlog. Connect a dead-letter queue so failing messages stop looping and are isolated for inspection.",
  "stencil.education.kafkaTopic.does":
    "Retains events in a partitioned log where every consumer group reads its own copy of each message.",
  "stencil.education.kafkaTopic.limits":
    "Bounded by partitions (default 3): at most one active replica per consumer group can read each partition, leaving extra replicas idle. On failure, consumers retry in place (default 10 deliveries), holding that partition before dead-lettering or skipping.",
  "stencil.education.kafkaTopic.fix":
    "Increase partitions when a consumer group has more replicas than partitions, speed up consumers to reduce lag and add a dead-letter route if poison messages must not be skipped.",
  "stencil.education.postgres.does":
    "Stores structured relational data and answers synchronous read and write queries from services.",
  "stencil.education.postgres.limits":
    "Adds configured service latency (default 40 ms) with unlimited parallelism in this engine. Server connection ceilings, query slots and lock contention are not enforced yet, though caller pools and timeouts still apply.",
  "stencil.education.postgres.fix":
    "Cache frequent reads in front of the database, set realistic query latency and configure caller timeouts, connection pools or circuit breakers so slow queries do not stall upstream threads.",
  "stencil.education.redisCache.does":
    "Keeps frequently read data in memory so applications can answer hot requests without hitting the database.",
  "stencil.education.redisCache.limits":
    "Adds configured latency (default 40 ms) with unlimited parallelism in this engine. With cache rules enabled, hit ratio depends on TTL, key count and popularity; a cold cache or simultaneous expiry sends miss bursts to the origin.",
  "stencil.education.redisCache.fix":
    "Extend TTL for stable data, enable one-fetch coalescing or serve-stale-while-refreshing to prevent stampedes and size the backing store to handle a cold-cache purge.",
  "stencil.education.awsLambda.does":
    "Runs serverless code per request or event without managing a fixed server fleet.",
  "stencil.education.awsLambda.limitsV2":
    "Bounded by allocated concurrency (default account preset: 1,000 max in-flight, shared across functions in the same scope), latency (default 250 ms) and failure rate. Requests over the cap are rejected; messages from a queue, topic or stream wait. Cold starts are not simulated.",
  "stencil.education.awsLambda.fix":
    "Increase allocated concurrency, shorten execution latency or buffer bursty traffic behind a queue instead of invoking functions synchronously.",
  "stencil.education.clientBrowser.does":
    "Originates user requests from a web browser and drives simulated traffic into the system.",
  "stencil.education.clientBrowser.limits":
    "Controlled by its configured emission rate (default 2 msg/s) or a routed traffic mix, plus saved simulation traffic shapes (constant, ramp, spike or burst). Sources have no internal capacity limit.",
  "stencil.education.clientBrowser.fix":
    "Adjust the rate or traffic mix to match expected demand, or use Inputs & capacity to test higher traffic multiples and see which downstream component saturates first.",
  "stencil.education.genericExternalApi.does":
    "Represents a third-party HTTP API outside your system, called over Request connections and optional endpoints.",
  "stencil.education.genericExternalApi.limitsV2":
    "Bounded by configured latency (default 250 ms in managed mode), failure rate and any global or per-endpoint rate and concurrency quotas. Requests over a limit are rejected; a queue keeps its messages and delivers them again. Without quotas, its ceiling is unknown rather than unlimited.",
  "stencil.education.genericExternalApi.fix":
    "Enter the provider’s real quota and latency, cut outbound calls with caching or batching and add caller timeouts, backoff and circuit breakers. Scaling your own callers will not raise a vendor quota.",
  "stencil.education.genericBatchJob.does":
    "Works through a set of records in one run, often on a schedule, and writes the results.",
  "stencil.education.genericBatchJob.limits":
    "Throughput is bounded by replicas, concurrency per replica and latency (default: 1 replica × 4 slots / 250 ms = 16/s), plus any CPU/memory limits, queue cap and failure rate. Schedules and restarts from a checkpoint are not simulated.",
  "stencil.education.genericBatchJob.fix":
    "Add replicas or raise concurrency so the run finishes sooner. If a service behind the job is the bottleneck, scale that service instead.",
  "stencil.education.genericRateLimiter.does":
    "Limits how many requests reach the services behind it, so a spike cannot overload them.",
  "stencil.education.genericRateLimiter.limits":
    "Works like a service (default: 1 replica × 4 slots / 250 ms = 16/s), and extra work waits for a free slot. Once you set a rate limit, requests over it are rejected, and so are requests that find every slot busy. Messages from a queue are not lost: they wait or are delivered again.",
  "stencil.education.genericRateLimiter.fix":
    "Set the rate limit to what the services behind it can handle. If the limiter’s own slots fill up first, lower its latency or raise concurrency. Give callers retries with backoff for rejected requests.",
  "stencil.education.opentelemetry.does":
    "Receives traces, metrics and logs from services, processes them and sends them on to monitoring tools.",
  "stencil.education.opentelemetry.limits":
    "Works like a service in the message path (default: 1 replica × 4 slots / 250 ms = 16/s), plus any CPU/memory limits, queue cap and failure rate. Dropping data when memory is full and keeping only a sample of traces are not simulated.",
  "stencil.education.opentelemetry.fix":
    "Add replicas or raise concurrency when telemetry backs up, or put a queue in front of it for bursts. Send telemetry over Message connections, so services do not wait for a reply.",
  "stencil.education.serverlessFunction.does":
    "Runs code on demand for each request or event, without servers to manage.",
  "stencil.education.serverlessFunction.limits":
    "Bounded by concurrent calls (default 4), latency (default 250 ms) and failure rate. Requests over the limit are rejected; messages from a queue, topic or stream wait. The default of 4 is a placeholder, not the platform’s real limit. Cold starts and CPU time limits are not simulated.",
  "stencil.education.serverlessFunction.fix":
    "Set concurrent calls to your platform’s real limit and shorten the function. Put a queue in front of work that can wait, and give other callers retries with backoff. For a log, add partitions: each is read one record at a time.",
  "stencil.education.workflowOrchestrator.does":
    "Runs workflows with several steps across services, and keeps track of what is done and what failed.",
  "stencil.education.workflowOrchestrator.limits":
    "Throughput is bounded by replicas, concurrency per replica and latency (default: 1 replica × 4 slots / 250 ms = 16/s). By default, a step that waits for a reply frees its slot. Undo steps, stored history and long timers are not simulated.",
  "stencil.education.workflowOrchestrator.fix":
    "Add replicas or raise concurrency when work queues up. Set a timeout and retries on the requests it sends, and make each step safe to repeat.",
  "stencil.education.streamProcessor.does":
    "Transforms, joins or moves records between streams, databases and warehouses.",
  "stencil.education.streamProcessor.limits":
    "Throughput is bounded by replicas, concurrency per replica and latency (default: 1 replica × 4 slots / 250 ms = 16/s). When it reads from a partitioned log, replicas beyond the number of partitions or shards stay idle. Time windows and checkpoints are not simulated.",
  "stencil.education.streamProcessor.fix":
    "If it falls behind a log, raise replicas and partitions together or shorten the work per record. If a service behind it is slow, put a queue between them.",
  "stencil.education.scheduler.does": "Starts jobs or data pipelines on a schedule, such as every hour or every night.",
  "stencil.education.scheduler.limits":
    "Sends messages at its rate (default 2 msg/s) or traffic mix. A saved simulation uses its own traffic instead. It has no capacity limit of its own. Calendars and dependencies between tasks are not simulated.",
  "stencil.education.scheduler.fix":
    "To model many jobs that start at once, add a burst to a saved simulation. Then scale the services that receive the work, or put a queue in front of them.",
  "stencil.education.ciCdDeployer.does":
    "Builds, tests and deploys services, or sets up the infrastructure they run on.",
  "stencil.education.ciCdDeployer.limits":
    "Its outgoing connections start as Deploys connections, which carry no messages. They show who deploys what, not load. If you change one to a Message or Request, it carries traffic at the node’s rate (default 2 msg/s).",
  "stencil.education.ciCdDeployer.fix":
    "Keep the Deploys connections, so deployments do not add load to your services. To test a webhook or an API call from a pipeline, change only that connection to a Message or Request.",
  "stencil.education.awsKinesis.does":
    "Keeps an ordered stream of records, split across shards. Every consumer group reads its own copy.",
  "stencil.education.awsKinesis.limits":
    "Bounded by shards (default 3): at most one replica per consumer group reads each shard, and extra replicas stay idle. A failing record gets up to 3 deliveries, then goes to a dead-letter route or is dropped. The MB/s and records/s limits of a real shard are not enforced yet.",
  "stencil.education.awsKinesis.fix":
    "Add shards when a consumer group has more replicas than shards. Speed up slow consumers to reduce lag. Connect a dead-letter route so failing records are not dropped.",
  "stencil.education.partitionedStream.does":
    "Keeps ordered events in a partitioned log. Every consumer group reads its own copy of each event.",
  "stencil.education.partitionedStream.limits":
    "Bounded by partitions (default 3): at most one replica per consumer group reads each partition, and extra replicas stay idle. A failing event gets up to 3 deliveries, then goes to a dead-letter route or is dropped. Limits on incoming data are not enforced yet.",
  "stencil.education.partitionedStream.fix":
    "Add partitions when a consumer group has more replicas than partitions. Speed up slow consumers to reduce lag. Connect a dead-letter route so failing events are not dropped.",
  "stencil.education.pubsubTopic.does": "Sends a copy of each message to every subscriber.",
  "stencil.education.pubsubTopic.limits":
    "Has no partitions, so every replica of a subscriber can work at the same time. How fast messages leave depends on the subscribers. A failing message gets up to 3 deliveries, then goes to a dead-letter route or is dropped.",
  "stencil.education.pubsubTopic.fix":
    "Add replicas to slow subscribers, or give a subscriber its own queue to hold bursts. Connect a dead-letter route so failing messages are not dropped.",
  "stencil.education.gcpPubsub.does":
    "Delivers a copy of each message to every subscription, and sends it again until a subscriber acknowledges it.",
  "stencil.education.gcpPubsub.limits":
    "Has no partitions, so every replica of a subscriber can work at the same time. A failing message is delivered again at once, without end, until a dead-letter route is connected (then 5 deliveries by default). Acknowledgement deadlines are not simulated.",
  "stencil.education.gcpPubsub.fix":
    "Connect a dead-letter topic so failing messages stop coming back. Add replicas to slow subscribers. Set a redelivery delay to leave time between attempts.",
  "stencil.education.azureServiceBusTopic.does":
    "Sends a copy of each message to every subscription. Each subscription has a built-in dead-letter queue.",
  "stencil.education.azureServiceBusTopic.limits":
    "Has no partitions, so every replica of a subscriber can work at the same time. A failing message gets up to 10 deliveries, then moves to the built-in dead-letter queue. It is not lost, even without a dead-letter route.",
  "stencil.education.azureServiceBusTopic.fix":
    "Add replicas to slow subscribers to clear a backlog. If messages pile up in the dead-letter queue, fix the consumer that fails or raise its max deliveries.",
  "stencil.education.rabbitmqExchange.does":
    "Passes each message on to the queues bound to it, by routing key, pattern or headers.",
  "stencil.education.rabbitmqExchange.limits":
    "Sends a copy to every binding that accepts the message type, and discards a type that no binding accepts. With no bindings at all, messages wait. If it feeds a consumer directly, a failing message gets up to 3 deliveries, then goes to a dead-letter route or is dropped.",
  "stencil.education.rabbitmqExchange.fix":
    "Connect a queue for each consumer. To model routing keys, choose which message types each connection passes. Add replicas to the consumers behind busy queues.",
  "stencil.education.messageQueue.does":
    "Holds messages until a consumer takes them. Each message goes to one consumer.",
  "stencil.education.messageQueue.limits":
    "Drain rate is bounded by downstream consumer capacity. A failing message gets up to 3 deliveries, then goes to a dead-letter route or is dropped.",
  "stencil.education.messageQueue.fix":
    "Add consumer replicas or lower their latency to clear a backlog. Connect a dead-letter queue so failing messages are kept for inspection, not dropped.",
  "stencil.education.azureServiceBusQueue.does":
    "Holds messages until a consumer takes them. Failing messages go to a built-in dead-letter queue.",
  "stencil.education.azureServiceBusQueue.limits":
    "Drain rate is bounded by downstream consumer capacity. A failing message gets up to 10 deliveries, then moves to the built-in dead-letter queue. It is not lost, even without a dead-letter route.",
  "stencil.education.azureServiceBusQueue.fix":
    "Add consumer replicas or lower their latency to clear a backlog. If messages pile up in the dead-letter queue, fix the consumer that fails or raise max deliveries.",
  "stencil.education.azureStorageQueue.does":
    "Holds small messages in an Azure Storage account until a background worker takes them.",
  "stencil.education.azureStorageQueue.limits":
    "Drain rate is bounded by downstream consumer capacity. A failing message gets up to 5 deliveries, then moves to a separate poison queue. It is not lost. This is how Azure Functions reads the queue; other readers set their own rules.",
  "stencil.education.azureStorageQueue.fix":
    "Add consumer replicas or lower their latency to clear a backlog. If messages pile up in the poison queue, fix the consumer that fails or raise max deliveries.",
  "stencil.education.rabbitmqQueue.does":
    "Holds messages until a consumer takes and acknowledges them. Each message goes to one consumer.",
  "stencil.education.rabbitmqQueue.limits":
    "Drain rate is bounded by downstream consumer capacity. A failing message gets up to 20 deliveries, the default of a RabbitMQ quorum queue. Then it goes to a dead-letter route or is dropped.",
  "stencil.education.rabbitmqQueue.fix":
    "Add consumer replicas or lower their latency to clear a backlog. Connect a dead-letter queue so failing messages are kept for inspection, not dropped.",
  "stencil.education.nosqlStore.does":
    "Stores documents or other flexible records, and answers many reads and writes at once.",
  "stencil.education.nosqlStore.limits":
    "Adds configured service latency (default 40 ms) with unlimited parallelism in this engine. Busy partitions, the provider’s throughput limits and replication delay are not simulated yet, though caller pools and timeouts still apply.",
  "stencil.education.nosqlStore.fix":
    "Cache frequent reads in front of the database. Choose a key that spreads data evenly. Set caller timeouts, connection pools or circuit breakers, so slow queries do not hold up callers.",
  "stencil.education.awsDynamodb.does":
    "Stores items in serverless tables and finds them by key. The partition key decides where each item is kept.",
  "stencil.education.awsDynamodb.limits":
    "Adds configured service latency (default 40 ms) with unlimited parallelism in this engine. The real limits of one partition (3,000 read units and 1,000 write units per second) are not enforced yet, though caller pools and timeouts still apply.",
  "stencil.education.awsDynamodb.fix":
    "Choose a partition key with many different values, so that no single partition gets most of the traffic. Cache frequent reads. Set caller timeouts, retries with backoff and circuit breakers.",
  "stencil.education.objectStore.does": "Stores files, images, backups and other content, and serves them over HTTP.",
  "stencil.education.objectStore.limits":
    "Adds configured service latency (default 40 ms) with unlimited parallelism in this engine. Request limits, bandwidth and rules that delete old files are not simulated yet, though caller pools and timeouts still apply.",
  "stencil.education.objectStore.fix":
    "Put a CDN with cache rules in front of public files. To model an upload event, draw a Message connection out of the store. Set caller timeouts and retries for large files.",
  "stencil.education.searchIndex.does": "Finds documents by their words, and can filter, group and count the results.",
  "stencil.education.searchIndex.limits":
    "Adds configured service latency (default 40 ms) with unlimited parallelism in this engine. Index size, the delay before new documents appear and rejected searches are not simulated yet, though caller pools and timeouts still apply.",
  "stencil.education.searchIndex.fix":
    "Send index updates through a queue or stream, so users do not wait for them. Cache popular searches. Set a realistic latency, and give callers a timeout and a circuit breaker.",
  "stencil.education.vectorStore.does":
    "Stores embeddings (numbers that describe meaning) and finds the most similar ones, for example for AI search.",
  "stencil.education.vectorStore.limits":
    "Adds configured service latency (default 40 ms) with unlimited parallelism in this engine. Memory use, search accuracy and the provider’s request limits are not simulated yet, though caller pools and timeouts still apply.",
  "stencil.education.vectorStore.fix":
    "Cache the results of common searches. Set a realistic latency and a caller timeout, so that a slow search does not hold up the AI answer.",
  "stencil.education.dataWarehouse.does": "Stores large amounts of data for reports and analysis.",
  "stencil.education.dataWarehouse.limits":
    "Adds configured service latency (default 40 ms) with unlimited parallelism in this engine. Compute size and query limits are not simulated yet, though caller pools and timeouts still apply.",
  "stencil.education.dataWarehouse.fix":
    "Do not query it while a user waits for a page. Load data through a stream or pipeline. Set a realistic latency, because large queries often take seconds, and give callers a timeout.",
  "stencil.education.apiGateway.does":
    "Gives your APIs one entry point that handles routing, access checks and rate limits.",
  "stencil.education.apiGateway.limits":
    "Adds latency (60 ms on a new node) and enforces the request rate and concurrent calls you set. Calls over a limit are rejected. No vendor limit is filled in, and without one concurrency is unlimited.",
  "stencil.education.apiGateway.fix":
    "Enter your gateway’s real limits and latency. Use a route table to send paths to different services. Put a CDN with cache rules in front of busy GET routes.",
  "stencil.education.graphqlApi.does":
    "Offers one endpoint where clients ask for exactly the fields they need, collected from several services.",
  "stencil.education.graphqlApi.limits":
    "Adds latency (60 ms on a new node) and enforces the request rate and concurrent calls you set. Without a limit, concurrency is unlimited. Each request goes to one connected service in turn; one query that calls several services is not simulated.",
  "stencil.education.graphqlApi.fix":
    "Set a request rate or a limit on concurrent calls. Cache data that many queries share. Load related records together, so that one query does not become many database calls.",
  "stencil.education.edgeCdn.does":
    "Keeps copies of pages, images and other responses close to users, and asks the origin only when it has no copy.",
  "stencil.education.edgeCdn.limits":
    "Adds transit latency (default 60 ms) with unlimited concurrency. Without cache rules, every request goes to the origin. With them, the hit ratio depends on how long items are kept, how many there are and their popularity. Separate caches per location are not simulated.",
  "stencil.education.edgeCdn.fix":
    "Add cache rules for busy GET routes. Turn on one fetch per item or serve stale while refreshing to protect the origin. Make sure the origin can take the load after a purge.",
  "stencil.education.loadBalancer.does": "Passes requests or client connections on to the services behind it.",
  "stencil.education.loadBalancer.limits":
    "Adds transit latency (default 60 ms) with unlimited concurrency. It sends requests to each connected service in turn, even to one that is down. Encryption work, sticky sessions and connection limits are not simulated.",
  "stencil.education.loadBalancer.fix":
    "If the services behind it fall behind, scale them. Set retries on the caller’s connection for failed requests. To skip services that are down, use the ADC stencil, which has health checks.",
  "stencil.education.serviceMesh.does":
    "Handles the traffic between services: encryption, retries, timeouts and splitting traffic.",
  "stencil.education.serviceMesh.limits":
    "Adds transit latency (default 60 ms) with unlimited concurrency. Its CPU use and encryption work are not simulated. Its own retry and timeout rules are not simulated either: set them on the connections instead.",
  "stencil.education.serviceMesh.fix":
    "Set timeouts, retries and circuit breakers on the callers’ connections. If a service falls behind, scale that service, not the mesh.",
  "stencil.education.dnsRouting.does":
    "Turns domain names into addresses, and can send users to a nearby or healthy region.",
  "stencil.education.dnsRouting.limits":
    "Plain DNS stencils take Depends on connections, which carry no messages. Route 53 and Traffic Manager take Requests. As part of a flow, DNS adds latency (default 60 ms) with unlimited concurrency. Cached answers and slow DNS updates are not simulated.",
  "stencil.education.dnsRouting.fix":
    "Keep the Depends on connection unless you model traffic between regions. DNS does not check health here. To skip targets that are down, use the ADC stencil, which has health checks.",
  "stencil.education.networkAdc.does":
    "Spreads requests across a group of servers, and skips servers that are down while health checks are on.",
  "stencil.education.networkAdc.limits":
    "Bounded by the throughput of its size (Gbps, at 64 kB per message by default), its high availability setting and transit latency (default 0.2 ms). When the active unit of a standby pair fails, traffic waits (default 3 s). Custom traffic rules are not simulated.",
  "stencil.education.networkAdc.fix":
    "Pick a larger size when it saturates, or switch high availability to an active-active cluster and add units. If the servers behind it are the bottleneck, scale those instead.",
  "stencil.education.wafFirewall.does":
    "Checks traffic before it reaches your services, and allows or blocks it by rule.",
  "stencil.education.wafFirewall.limits":
    "Each outgoing connection has a firewall rule, Allow or Deny. Denied messages count as blocked, and a caller that waits for a reply gets an error. Adds transit latency (default 60 ms) with unlimited concurrency. Checking the content of requests is not simulated.",
  "stencil.education.wafFirewall.fix":
    "If wanted traffic is blocked, set the firewall rule on that connection back to Allow. To model an appliance with a throughput limit, use the Firewall (NGFW) stencil.",
  "stencil.education.ngfwAppliance.does": "Inspects traffic between networks, and allows or blocks it by rule.",
  "stencil.education.ngfwAppliance.limits":
    "Bounded by the throughput of its size (Gbps, at 64 kB per message by default), its high availability setting and transit latency (default 0.5 ms). When the active unit of a standby pair fails, traffic waits (default 3 s). Threat detection is not simulated.",
  "stencil.education.ngfwAppliance.fix":
    "Pick a larger size when it saturates, or switch high availability to an active-active cluster. Set message size to match your traffic. If wanted traffic is blocked, set the firewall rule on that connection back to Allow.",
  "stencil.education.networkForwarding.does": "Passes traffic between networks, sites or servers.",
  "stencil.education.networkForwarding.limits":
    "Bounded by the throughput of its size (Gbps, at 64 kB per message by default) and its high availability setting. Transit latency is very low (default 0.05 ms for a router, less for a switch). When the active unit of a standby pair fails, traffic waits (default 3 s).",
  "stencil.education.networkForwarding.fix":
    "Pick a larger size when it saturates, or switch high availability to an active-active cluster. Set message size if your messages are not close to 64 kB.",
  "stencil.education.telemetrySink.does":
    "Collects logs, metrics, traces or errors, and shows them on dashboards and in alerts.",
  "stencil.education.telemetrySink.limits":
    "Incoming connections start as Telemetry connections, which carry no messages. They show what is monitored, not load. If you change one to a Message, messages end here at once, with no queue or limit.",
  "stencil.education.telemetrySink.fix":
    "Keep the Telemetry connections, so monitoring does not add load. To model the load of sending telemetry, use the OpenTelemetry Collector stencil, which has replicas and a queue.",
  "stencil.education.biAnalytics.does": "Shows dashboards and reports built from your data.",
  "stencil.education.biAnalytics.limits":
    "Messages end here at once (0 ms), with no queue or limit. It only receives: a connection out of it carries nothing. Report schedules and cached dashboards are not simulated.",
  "stencil.education.biAnalytics.fix":
    "Connect a warehouse to it with a Message, not a Request, because a store only sends Messages on. Keep reports off the database that your users depend on.",
  "stencil.education.secretStore.does":
    "Keeps passwords, API keys and certificates for services to read when they start.",
  "stencil.education.secretStore.limits":
    "Incoming connections start as Secret connections, which carry no messages. They show which services need which secrets. If you change one to a Request, it gets an answer at once, with no limit. Changing secrets on a schedule is not simulated.",
  "stencil.education.secretStore.fix":
    "Keep the Secret connections, and let services hold secrets in memory instead of asking on every request. To model slow or limited calls, use the External API stencil instead.",
  "stencil.education.configStore.does":
    "Keeps settings and feature flags outside the code, for services to load when they start or check from time to time.",
  "stencil.education.configStore.limits":
    "Incoming connections start as Config connections, which carry no messages. They show which services read which settings. If you change one to a Request, it gets an answer at once, with no limit. Rules that decide a feature flag are not simulated.",
  "stencil.education.configStore.fix":
    "Keep the Config connections, and list the settings that each service reads on them. To model slow or limited calls on every request, use the External API stencil instead.",
  "stencil.education.identityProvider.does": "Signs in users or services, and gives them tokens or permissions.",
  "stencil.education.identityProvider.limits":
    "Incoming connections start as Identity connections, which carry no messages. They show who gets access from where. If you change one to a Request, it gets an answer at once, with no limit. Sign-in pages and expiring tokens are not simulated.",
  "stencil.education.identityProvider.fix":
    "Keep the Identity connections, and let services check tokens themselves, so they do not ask on every request. To model slow or limited calls, use the External API stencil instead.",
  "stencil.education.messagingInfra.does":
    "Shows the Kafka cluster or schema registry that your topics and services use.",
  "stencil.education.messagingInfra.limits":
    "Has no partitions, queue or limit of its own. Messages sent through it pass on with no delay (0 ms). Connections to a schema registry start as Depends on connections, which carry no messages.",
  "stencil.education.messagingInfra.fix":
    "Send messages through the Kafka Topic stencil, which has partitions, lag and retries. Keep the cluster as context, or draw it as a boundary around its topics.",
  "stencil.education.clusterDeployment.does":
    "Runs copies of your containers on Kubernetes, and replaces them step by step on an update.",
  "stencil.education.clusterDeployment.limits":
    "In a flow, it works like a service (default: 1 replica × 4 slots / 250 ms = 16/s). Only the Kubernetes Deployment stencil supports autoscaling. Placing containers on machines is not simulated.",
  "stencil.education.clusterDeployment.fix":
    "Add replicas, or turn on autoscaling on a Kubernetes Deployment. To show a whole cluster, draw a boundary around its services instead.",
  "stencil.education.clientApp.does": "Sends requests from a person, a mobile app or a device into the system.",
  "stencil.education.clientApp.limits":
    "Sends messages at its rate (default 2 msg/s) or traffic mix. A saved simulation uses its own traffic instead: constant, ramp, spike or burst. It has no capacity limit of its own.",
  "stencil.education.clientApp.fix":
    "Set the rate or traffic mix to match the demand you expect. Use Inputs & capacity to try more traffic and see which component falls behind first.",
  "stencil.education.eventSource.does":
    "Sends events into the system from outside, such as webhooks, code changes or database changes.",
  "stencil.education.eventSource.limits":
    "Sends messages at its rate (default 2 msg/s) or traffic mix. A saved simulation uses its own traffic instead. It has no capacity limit of its own. Checking webhook signatures and delays in reading database changes are not simulated.",
  "stencil.education.eventSource.fix":
    "Put a queue or a stream behind it, so that bursts wait instead of overloading services. To test the peak, raise the rate or add a burst to a saved simulation.",
  "stencil.education.stripeApi.does": "Takes payments and handles billing through Stripe’s HTTP API.",
  "stencil.education.stripeApi.limits":
    "Uses Stripe’s live limits by default: 100 req/s and 50 concurrent calls for the whole account, and 25 req/s for each endpoint you add. Latency is 250 ms by default. The sandbox allows 25 req/s. Requests over a limit are rejected; a queue delivers its messages again.",
  "stencil.education.stripeApi.fix":
    "Put a queue and a worker service in front of payments that can wait. Give callers retries with backoff. Use webhooks instead of asking again and again. Scaling your own callers will not raise Stripe’s limit.",
  "stencil.education.modelApi.does":
    "Runs an AI model and returns its answer, such as text, embeddings or a prediction.",
  "stencil.education.modelApi.limits":
    "Bounded by latency (default 250 ms), failure rate and the request rate and concurrent calls you set. Requests over a limit are rejected; a queue delivers its messages again. No provider limit is filled in, and without one concurrency is unlimited. The inspector has no setting for token limits yet.",
  "stencil.education.modelApi.fix":
    "Enter your provider’s real request limit and a realistic latency, often several seconds. Cache repeated prompts. Put a queue and a worker service in front of work that can wait.",
  // Checks: findings of the rules in src/checks/rules, worded in src/checks/rulePresentation.ts. {name}, {broker},
  // {service}, {path} and the like are names from the person's diagram; a list placeholder ("{consumers}") already
  // reads "A", "A and B" or "A, B and 2 more".
  "findings.namesMore": "{first}, {second} and {count, plural, one {{count} more} other {{count} more}}",
  "findings.quoted": "“{name}”",
  "findings.deadLetterName": "Failed messages are dropped",
  "findings.deadLetterAbout":
    "A message that keeps failing is redelivered up to the broker's delivery limit, then dropped unless there's a dead-letter route. Fires for a broker with consumers and no dead-letter route that takes their failed messages: a warning when a consumer can fail in this diagram, a suggestion for a queue. A broker that redelivers until a message expires (SQS, Pub/Sub) gets a warning when a consumer can fail; one with a built-in dead-letter queue (Service Bus) gets none.",
  "findings.expireTitle": "Failed messages come back until they expire",
  "findings.expire":
    "{name} {why, select, rate {fails {rate} of messages} other {fails messages in “{simulation}”}}{more, plural, =0 {} one { (and {more} more consumer can fail)} other { (and {more} more consumers can fail)}}, and {broker} has no dead-letter queue: a message that always fails is received again{waits, select, true { every {wait}} other {}} until the broker's retention ends, taking consumer time on each try.",
  "findings.expireWhy":
    "Without a redrive policy the broker keeps redelivering a message its consumers can't handle. A dead-letter queue with a receive limit sets it aside to inspect and replay.",
  // A log such as Kinesis or Kafka, read by a Lambda function: a failed record is read again and again.
  "findings.blockedTitle": "A failed record holds up its partition",
  "findings.blocked":
    "{name} {why, select, rate {fails {rate} of messages} other {fails messages in “{simulation}”}}{more, plural, =0 {} one { (and {more} more consumer can fail)} other { (and {more} more consumers can fail)}}, and Lambda reads a failed record from {broker} again until it expires: one that always fails keeps every record after it in its partition waiting.",
  "findings.blockedWhy":
    "By default Lambda retries a failed record from Kinesis or Kafka until the record expires, which can take a week. With a limit on deliveries and a dead-letter queue, one bad record is set aside and the rest go on.",
  "findings.giveUpAfter":
    "{count, plural, one {Give up after {count} delivery, to a dead-letter queue} other {Give up after {count} deliveries, to a dead-letter queue}}",
  "findings.skippedTitle": "Failed records are skipped",
  "findings.skipped":
    "{name} {why, select, rate {fails {rate} of messages} other {fails messages in “{simulation}”}}{more, plural, =0 {} one { (and {more} more consumer can fail)} other { (and {more} more consumers can fail)}}, and {gap, select, none {{broker} has no dead-letter queue} any {{broker}'s dead-letter route doesn't take any message} other {{broker}'s dead-letter route doesn't take {types}}}: records that fail {deliveries, plural, =1 {once} one {{deliveries} time} other {{deliveries} times}} are skipped and never processed.",
  "findings.skippedWhy":
    "A failed record can't go back into a log: its consumer retries in place, holding the partition, then publishes the record to a dead-letter topic, or commits past it when there isn't one (or the route's filter doesn't take it). A dead-letter topic keeps it to inspect and replay.",
  "findings.lost":
    "{name} {why, select, rate {fails {rate} of messages} other {fails messages in “{simulation}”}}{more, plural, =0 {} one { (and {more} more consumer can fail)} other { (and {more} more consumers can fail)}}, and {gap, select, none {{broker} has no dead-letter queue} any {{broker}'s dead-letter route doesn't take any message} other {{broker}'s dead-letter route doesn't take {types}}}: messages that run out of deliveries ({deliveries}) are lost.",
  "findings.lostWhy":
    "A message that keeps failing is redelivered up to the broker's delivery limit, then goes to the broker's dead-letter route, or is dropped when there isn't one (or its filter doesn't take the message). A dead-letter queue keeps it to inspect and replay.",
  "findings.noDeadLetterTitle": "{broker} has no dead-letter queue",
  "findings.someFailedTitle": "Some failed messages in {broker} are {skipped, select, true {skipped} other {dropped}}",
  // {consumers} is one name or several ("Billing and Shipping"): a sentence without them as its subject fits both.
  "findings.noDeadLetter":
    "If {consumers} can't handle a message, it's {skipped, select, true {skipped} other {dropped}} after {deliveries, plural, one {{deliveries} delivery} other {{deliveries} deliveries}}{gap, select, none {} any {: {broker}'s dead-letter route doesn't take any message} other {: {broker}'s dead-letter route doesn't take {types}}}. A command queue is where losing messages hurts most.",
  "findings.addDeadLetter": "Add dead-letter queue",
  "findings.takeAll": "Send every failed message to {name}",
  "findings.noReaderName": "Nobody reads a topic or queue",
  "findings.noReaderAbout":
    "A topic or queue that receives messages and has no consumer: a topic keeps every message unread, a queue's backlog only grows. Fires for a broker with incoming flows and no route out: a suggestion when it's a dead-letter queue.",
  // Dead letters: failed messages set aside in a dead-letter queue.
  "findings.pileUpTitle": "Dead letters pile up in {broker}",
  "findings.pileUp":
    "Nothing in the diagram reads {broker} or alerts on it: failed messages stay there until someone looks.",
  "findings.pileUpWhy":
    "A dead-letter queue has no automatic cleanup. Someone should be told when messages land there, and be able to replay them.",
  "findings.noReaderTitle": "Nobody reads {broker}",
  "findings.noReaderDenied":
    "{producers} {queue, select, true {{count, plural, =1 {sends} other {send}}} other {{count, plural, =1 {publishes} other {publish}}}} to {broker}, but its only {denied, plural, =1 {route out is a deny rule} other {routes out are deny rules}}: every message is blocked, and nothing reads it.",
  "findings.noReaderTopic":
    "{producers} {count, plural, =1 {publishes} other {publish}} to {broker}, but nothing consumes it: it keeps every message, unread.",
  "findings.noReaderQueue":
    "{producers} {count, plural, =1 {sends} other {send}} to {broker}, but nothing consumes it: messages pile up.",
  "findings.noReaderTopicWhy":
    "A topic keeps what's published until its retention ends, whether anything reads it or not. With no consumer group, nothing acts on its messages, and more partitions don't change that.",
  "findings.noReaderQueueWhy":
    "A queue with producers and no consumers only grows. Every queue should have a consumer that takes its messages.",
  "findings.addReader": "Add a reader…",
  "findings.addConsumer": "Add a consumer…",
  // {id}: the node's id in the file, shown as typed.
  "findings.pickReader": "Pick a component to read from {name}, then add it and connect {id} to it.",
  "findings.cycleName": "Requests go round in a circle",
  "findings.cycleAbout":
    "When requests go round in a circle, a slow call holds every service on the loop, and timeouts and retries multiply around it. Fires for every loop of requests (sync flows); messages and dependencies don't count.",
  // {path}: the services in order, "A → B → A".
  "findings.cycle":
    "{path}: each service waits for the next. A slow call holds all of them, and timeouts and retries multiply around the loop.",
  // {count} is 2 or more.
  "findings.cycleMany":
    "{path}: each service waits for the next ({count, plural, one {{count} services are on loops like this one} other {{count} services are on loops like this one}}). A slow call holds all of them, and timeouts and retries multiply around the loop.",
  "findings.cycleWhy":
    "A loop of synchronous requests is a distributed-monolith trait: none of the services can be deployed, scaled or fail on its own. Making one call a message breaks the loop.",
  // {name}: a connection, by its label or "From → To". It becomes a message instead of a request that waits.
  "findings.makeMessage": "Make {name} a message",
  "findings.chainName": "Requests chained too deep",
  "findings.chainAbout":
    "Every service a request waits on must be up for the request to succeed, and their latencies add up: three services at 99.99% give 99.97% at best. Fires when requests go from service to service {count, plural, one {{count} or more times} other {{count} or more times}} in a row; calls from clients and gateways, and into stores, don't count.",
  // {count} is 3 or more. In the next message it counts the services in {path}.
  "findings.chainTitle": "{count, plural, one {{count} requests deep} other {{count} requests deep}}",
  "findings.chain":
    "{path}: each service waits for the next, so all {count} must be up, and their latencies add up. Making the last call a message means {head} no longer waits for {tail}.",
  "findings.chainWhy":
    "Each synchronous hop lowers availability and adds latency: a request succeeds only when every service it waits on does. Turning a call into a message lets the caller finish without waiting.",
  "findings.databaseName": "A service uses another service's database",
  "findings.databaseAbout":
    "Each service's data should be private to it and reached through its API: a second service using the same tables couples their deploys and schemas. Fires for a flow from a service into a database in a boundary that holds the service using it; warehouses, object storage and connectors don't count.",
  "findings.databaseTitle": "{user} uses {owner}'s database",
  "findings.database":
    "{store} sits in {boundary} with {owner}, which uses it. {user}, outside {boundary}, goes to it directly: a change to its tables now has to ship in both.",
  "findings.databaseInTitle": "{user} uses a database in {boundary}",
  "findings.databaseIn":
    "{store} is used by {owners} in {boundary}, and {user}, outside it, goes to it directly. If {boundary} is one team, ask its services instead; if it's a network, ignore this here.",
  "findings.databaseWhy":
    "Database per service: each service's data stays private to it and is reached only through its API. A second service using the same tables couples their deploys and schemas, so neither can change them alone.",
  // Send the request to that service instead of to its database.
  "findings.askInstead": "Ask {name} instead",
  "findings.gatewayName": "A client goes around the gateway",
  "findings.gatewayAbout":
    "Traffic from outside should come in through a gateway or firewall that filters attacks and limits the rate. Fires for an outside client calling a service you run directly, when the diagram's other traffic comes in through a gateway; managed platforms with their own front door don't count.",
  "findings.gatewayTitle": "{clients} {count, plural, =1 {calls} other {call}} {service} directly",
  "findings.gateway":
    "Traffic from outside comes in through {door}, but {clients} {count, plural, =1 {reaches} other {reach}} {service} without going through it: nothing in front of {service} filters attacks or limits the rate.",
  "findings.gatewaySettings":
    "Its direct connections carry settings (a filter, a message type, timing) or mix requests and messages, which a gateway in between would change: put one in front by hand.",
  "findings.gatewayShared":
    "Each gateway here also routes elsewhere, so this traffic would be shared out among its routes: put one in front by hand.",
  "findings.gatewayWhy":
    "Traffic from the internet should pass a gateway or web application firewall before it reaches a service: it terminates TLS, filters attacks, verifies who's calling and limits the rate, in one place.",
  "findings.goThrough": "Go through {name}",
  "findings.putInFront": "Put {name} in front",
  "findings.capacityName": "Can't keep up",
  "findings.capacityAbout":
    "A service or broker over 100% at the diagram's own rates has a backlog that only grows. Uses Show capacity's analysis at free-play rates (each source's rate), and reports the busiest service, broker or database with a limit on its queries.",
  "findings.capacityTitle": "{name} can't keep up",
  "findings.capacity":
    "At the diagram's own rates{rates, select, own {} all { ({rate} per source)} other { (sources without a rate send {rate})}}, it gets {offered} and {handles, select, true {handles {capacity} ({percent})} other {can't handle any}}: {managed, select, true {{rejected} may be rejected.} other {its backlog only grows.}}",
  // A database that works on a limited number of queries at once, at most {capacity}.
  "findings.capacityDatabase":
    "At the diagram's own rates{rates, select, own {} all { ({rate} per source)} other { (sources without a rate send {rate})}}, it gets {offered} and handles {capacity} ({percent}): queries wait, in it or in what calls it.",
  "findings.capacityDatabaseWhy":
    "A database with a limit works on that many queries at once, whoever sends them. More replicas of its callers don't add to it.",
  // {replicas} is a number too, and it decides nothing here: put it where no word has to agree with it.
  "findings.capacityIdle":
    "{idle, plural, one {{idle} of its {replicas} replicas sits idle} other {{idle} of its {replicas} replicas sit idle}}: a consumer group can't use more consumers than partitions.",
  "findings.capacityEstimate": "A feedback loop didn't settle, so these are estimates.",
  "findings.capacityWhy":
    "A service that gets more than it can handle never catches up: latency and backlog grow until something times out. Live view's Show capacity has the same numbers.",
  // A hot key: one key that a large part of a topic's messages have. They all go to one partition, which one reader reads.
  "findings.hotKeyName": "Hot key",
  "findings.hotKeyAbout":
    "A topic that gets more than it can handle at the diagram's own rates, and wouldn't if its messages were spread evenly over its partitions: all messages of one key go to one partition. Uses Show capacity's analysis, with autoscaled readers at their maximum.",
  "findings.hotKeyTitle": "{name} can't keep up with its hot key",
  // After "it gets 30/s and handles 20/s: its backlog only grows." Something before it can't keep up either.
  "findings.hotKeyHeldBack": "That holds if everything before it keeps up.",
  "findings.hotKeyEven": "With its messages spread evenly over its partitions, it would handle {even}.",
  "findings.hotKeyScales": "These numbers are with the most replicas that autoscaling allows.",
  "findings.hotKeyWhy":
    "All messages of one key go to the same partition, and one reader of a consumer group reads a partition. Other readers can't take over its messages.",
  "findings.outageTitle": "{name} is {status, select, down {down} other {paused}}",
  "findings.outage":
    "It's saved as {status, select, down {down} other {paused}}, so it handles nothing: {where, select, broker {messages wait in {brokers}} wait {messages wait} other {messages sent to it fail}} until it's back.",
  "findings.outageWhy":
    "A service saved as down or paused starts that way in live view. Behind a topic or queue its messages wait; pushed to it, they fail.",
  "findings.setReplicas": "Set replicas to {count}",
  "findings.setPartitions": "Set {name} partitions to {count}",
  "findings.setBoth": "Set replicas to {replicas} and {name} partitions to {partitions}",
  // A network device's size, as its stencil offers them.
  "findings.useSize": "Use the {size, select, branch {branch} campus {campus} other {data centre}} size ({model})",
  "findings.singleName": "Every request goes through one replica",
  "findings.singleAbout":
    "A service or gateway with one replica that an entry point's every request goes through stops that entry when it stops. Fires when the diagram says it runs one replica, and as a warning when it's also {percent} busy or more at the diagram's own rates; managed gateways, serverless and async consumers don't count.",
  "findings.singleTitle": "Every request goes through one {name}",
  "findings.singleDevice":
    "It's a single unit, and every request from {entries} goes through it: if it fails, {entries} {count, plural, =1 {gets} other {get}} nothing.",
  "findings.singleDeviceBusy":
    "It's a single unit at {busy} of its throughput, and every request from {entries} goes through it: if it fails, {entries} {count, plural, =1 {gets} other {get}} nothing. A standby unit keeps traffic flowing; more throughput needs a bigger size.",
  "findings.singleDeviceWhy":
    "Network devices fail like any other box: a power supply, a crash, an upgrade. An active-standby pair keeps the path up while one unit is out.",
  "findings.makePair": "Make it an HA pair",
  "findings.single":
    "It runs 1 replica, and every request from {entries} goes through it: if it stops, {entries} {count, plural, =1 {gets} other {get}} nothing.",
  "findings.singleBusy":
    "It runs 1 replica at {busy} of what it can handle, and every request from {entries} goes through it: if it stops or slows, {entries} {count, plural, =1 {gets} other {get}} nothing.",
  "findings.singleMore":
    "More replicas alone can't bring it under its limit: it needs faster processing or more concurrency too.",
  "findings.singleWhy":
    "Redundancy is what turns one instance's availability into a service's: with two replicas, one can stop (a deploy, a crash, a node drained) while the other answers.",
  // An identity a service signs in with (Azure's managed identity, AWS's IAM role, Google Cloud's service account).
  "findings.identityName": "Services read secrets without an identity",
  "findings.identityAbout":
    "A service needs a credential to open a vault; stored with the service, it's one more secret. A workload identity (managed identity, IAM role, service account) needs none. Fires once per diagram, for services on a cloud with a Secret dependency and no Identity dependency; config stores and Kubernetes Secrets don't count.",
  "findings.identityTitle":
    "{count, plural, =1 {{services} reads secrets without an identity} one {{count} services read secrets without an identity} other {{count} services read secrets without an identity}}",
  "findings.identity":
    "{services} {count, plural, =1 {reads} other {read}} secrets from {stores}, but the diagram doesn't say what {count, plural, =1 {it signs} other {they sign}} in as. With {cloud, select, azure {a managed identity} aws {an IAM role} gcp {a service account} other {a workload identity}}, {count, plural, =1 {it gets} other {they get}} in with no stored credential to leak or rotate.",
  "findings.identityByHand": "That's too big a change for one step (an edit batch): add the identity by hand.",
  "findings.identityShares":
    "One for each service is too big a change for one step (an edit batch), so the fix adds one they share.",
  "findings.identityWhy":
    "A service needs a credential to open a vault, and one stored with the service is just one more secret. A workload identity (an Azure managed identity, an AWS IAM role, a Google Cloud service account) signs it in with nothing to store or rotate, and one per service gives each only the access it needs (least privilege).",
  "findings.addIdentity":
    "{cloud, select, azure {{count, plural, =1 {Add a managed identity} other {Add managed identities}}} aws {{count, plural, =1 {Add an IAM role} other {Add IAM roles}}} gcp {{count, plural, =1 {Add a service account} other {Add service accounts}}} other {{count, plural, =1 {Add a workload identity} other {Add workload identities}}}}",
  "findings.shareIdentity":
    "{cloud, select, azure {Add one shared managed identity} aws {Add one shared IAM role} gcp {Add one shared service account} other {Add one shared identity per cloud}}",
  "findings.oneIdentity": "One shared identity",
  "findings.onePerCloud": "One shared per cloud",
  "findings.registryName": "Avro or Protobuf without a schema registry",
  "findings.registryAbout":
    "Kafka's Avro and Protobuf serializers put a schema id from a registry in every record: without one, consumers can't decode the records and nothing stops an incompatible schema change. Fires once per diagram, for Kafka topics whose content type or label says Avro or Protobuf when no schema registry is drawn.",
  "findings.topicsMore": "{topic} and {count, plural, one {{count} more topic} other {{count} more topics}}",
  // {formats}: Avro, Protobuf, or both. {topics}: a topic's name, or "orders and 2 more topics".
  "findings.registryTitle": "{formats} on {topics}, but no schema registry",
  "findings.registry":
    "{topics} {count, plural, =1 {carries} other {carry}} {formats}{clients, select, both { (writers: {writers}; readers: {readers})} writers { (writers: {writers})} readers { (readers: {readers})} other {}}. With no schema registry, consumers can't look up the schema a record was written with, and nothing verifies that a new version of it is compatible.",
  "findings.registryByHand": "That's too big a change for one step (an edit batch): add the registry by hand.",
  "findings.registryWhy":
    "Kafka's Avro and Protobuf serializers write a schema id from the registry in front of every record, and the registry refuses a schema change that readers couldn't handle. Without it, producers and consumers have to agree on schemas some other way.",
  // A product name (Confluent Schema Registry); the node it adds is called that.
  "findings.addRegistry": "Add Schema Registry",
  "findings.droppedName": "Messages are lost in a simulation",
  "findings.droppedAbout":
    "Run simulations plays the diagram's saved simulations and reports messages they lose that no other check explains. Only on demand, and never for losses a simulation causes on purpose: at a node it takes down or makes fail, or counts its own expectations name.",
  "findings.droppedAtTitle": "Messages are lost at {broker}",
  "findings.droppedAt":
    "Messages {known, select, true {that kept failing at {consumers}} other {that kept failing}} ran out of deliveries and were lost: {cause, select, route {{broker}'s dead-letter route doesn't take them} self {{broker} is itself a dead-letter queue} other {{broker} has no dead-letter queue}}.",
  "findings.droppedToTitle": "Failed {requests, select, true {requests} other {messages}} to {name} are lost",
  "findings.droppedTo":
    "{name} fails some of what it's sent, and nothing delivers it again: there's no queue or topic in front of it to redeliver.",
  "findings.droppedWhy":
    "A message that fails where nothing can deliver it again, or that runs out of deliveries with no dead-letter route, is gone. Whether that happens depends on the traffic and the failures a simulation plays, so only playing it shows where, and how many.",
  // Counts of messages. {simulation}: a saved simulation's title. "The first minute of" when its playback was cut at a minute.
  "findings.evidenceDropped":
    "{count, plural, one {# dropped} other {# dropped}} in {capped, select, true {the first minute of “{simulation}”} other {“{simulation}”}}",
  "findings.evidenceUnread":
    "{count, plural, one {# left unread} other {# left unread}} in {capped, select, true {the first minute of “{simulation}”} other {“{simulation}”}}",

  // The Checks card.
  "checksCard.warning": "Warning",
  "checksCard.suggestion": "Suggestion",
  "checksCard.warnings": "Warnings",
  "checksCard.suggestions": "Suggestions",
  "checksCard.select": "Select and show what it involves",
  "checksCard.evidence": "In the simulations",
  "checksCard.moreSimulations": "and {count, plural, one {{count} more simulation} other {{count} more simulations}}",
  // A label before the names of the nodes and connections a finding is about.
  "checksCard.involves": "Involves",
  // Said by screen readers for the count on a collapsed boundary's card: what Checks found on anything inside it.
  // {name} is the boundary's.
  "checksCard.inside": "{count, plural, one {# finding} other {# findings}} in {name}",
  "checksCard.selectName": "Select {name}",
  "checksCard.checkingChange": "Checking your change…",
  "checksCard.more": "More: ignore, turn off, about",
  "checksCard.moreDiagram": "More: turn off, about",
  "checksCard.moreTip": "Ignore, turn off, about",
  "checksCard.moreDiagramTip": "Turn off, about",
  // "or" stands before other ways to make the same fix, each a button.
  "checksCard.orInstead": "Or instead",
  "checksCard.or": "or",
  "checksCard.options": "Finding options",
  // Ignore this finding for this node or connection only; "Turn off this check" stops the check in the whole diagram.
  "checksCard.ignoreHere": "Ignore here…",
  "checksCard.turnOff": "Turn off this check",
  "checksCard.about": "About this check",
  "checksCard.reason": "Why it's fine here (optional)",
  "checksCard.ignore": "Ignore",
  "checksCard.close": "Close checks",
  "checksCard.checking": "Checking…",
  "checksCard.warningCount": "{count, plural, one {{count} warning} other {{count} warnings}}",
  "checksCard.suggestionCount": "{count, plural, one {{count} suggestion} other {{count} suggestions}}",
  "checksCard.notListed": "{count, plural, one {{count} more not listed} other {{count} more not listed}}",
  "checksCard.clean": "Nothing found. {count, plural, one {{count} check ran} other {{count} checks ran}}.",
  "checksCard.empty": "Nothing to check yet: add a node and its checks run as you draw.",
  "checksCard.showMore": "{count, plural, one {Show {count} more of {total}} other {Show {count} more of {total}}}",
  "checksCard.ignoredCount": "{count, plural, one {{count} ignored} other {{count} ignored}}",
  "checksCard.offCount": "{count, plural, one {{count} check off} other {{count} checks off}}",
  "checksCard.aboutChecks": "About checks",
  "checksCard.showAgain": "Show again",
  "checksCard.turnOn": "Turn on",
  "checksCard.all": "All checks",
  // After a click on a finding's fix, when nothing changed in the diagram.
  "checksCard.fixNotApplied": "Couldn't apply the fix. Try again, or make the change by hand.",
  "checksCard.fixOvertaken": "Couldn't apply the fix: the diagram changed.",
  "checksCard.nothingToFix": "Nothing to fix: the diagram already changed.",
  "checksCard.added": "Added {names}",
  "checksCard.wholeDiagram": "This finding applies to the whole diagram and can't be ignored here.",
  "checksCard.ignored": "Ignored here. It's kept in the file.",
  "checksCard.shownAgain": "Shown again",
  // {name}: a check's name.
  "checksCard.isOff": "“{name}” is off for this diagram",
  "checksCard.isOn": "“{name}” is on again",
  // Run simulations: plays the diagram's saved simulations in the background to count lost messages.
  "checksCard.run": "Run simulations",
  "checksCard.runAgain": "Run again",
  "checksCard.stop": "Stop",
  "checksCard.runTip": "Play up to a minute of each saved simulation to check expectations and count lost messages",
  "checksCard.stopTip": "Stop playing (Esc)",
  "checksCard.playing": "Playing {index} of {total}: “{title}”…",
  "checksCard.stoppedEdit": "Stopped: the diagram changed.",
  "checksCard.stoppedFailed": "Couldn't play the simulations.",
  "checksCard.stoppedTimeout": "Out of time: the simulations are too big to play here.",
  "checksCard.stoppedUnsupported":
    "This browser can't play them in the background, and the diagram is too big to play here.",
  "checksCard.stopped": "Stopped.",
  "checksCard.stale": "The diagram changed since the simulations played.",
  // {count} simulations, never shown as a number.
  "checksCard.allTooBig": "The {count, plural, =1 {simulation is} other {simulations are}} too big to play here.",
  "checksCard.allOutOfTime":
    "Out of time: the {count, plural, =1 {simulation is} other {simulations are}} too big to play here.",
  "checksCard.played": "Played {count, plural, one {# simulation} other {# simulations}}",
  // {count} simulations: each is played for a minute at most.
  "checksCard.capped": "{count, plural, one {{count} stopped after a minute} other {{count} stopped after a minute}}",
  "checksCard.allCapped": "each stopped after a minute",
  // Part of a line, "Played 2 simulations · counts on 3 findings": that many findings now show how many messages were lost.
  "checksCard.counted": "counts on {count, plural, one {# finding} other {# findings}}",
  "checksCard.noneLost": "no messages lost",
  // Losses the simulation causes itself, by taking <node>a service</node> down or making it fail.
  "checksCard.plannedDropped":
    "On purpose: {count, plural, one {# dropped} other {# dropped}} at <node>{name}</node>, {why, select, down {which “{simulation}” takes down} fails {which “{simulation}” makes fail} other {as “{simulation}” expects}}.",
  "checksCard.plannedUnread":
    "On purpose: {count, plural, one {# left unread} other {# left unread}} in <node>{name}</node>, {why, select, down {which “{simulation}” takes down} fails {which “{simulation}” makes fail} other {as “{simulation}” expects}}.",
  "checksCard.selectIt": "Select it",
  // {count} more places where messages were lost on purpose.
  "checksCard.morePlanned": "And {count, plural, one {{count} more} other {{count} more}} on purpose.",
  "checksCard.oneTooBig": "“{title}” starts too much traffic to play here: not counted.",
  // {count} simulations.
  "checksCard.manyTooBig":
    "{count, plural, one {{count} starts too much traffic to play here: not counted.} other {{count} start too much traffic to play here: not counted.}}",
  "checksCard.oneUnplayed": "Out of time before “{title}”: not counted.",
  // {count} more simulations.
  "checksCard.manyUnplayed":
    "Out of time before {count, plural, one {{count} more} other {{count} more}}: not counted.",
  // What a saved simulation says should happen; counts of expectations that held or didn't.
  "checksCard.expectations": "Expectations",
  "checksCard.passed": "{count, plural, one {{count} passed} other {{count} passed}}",
  "checksCard.failed": "{count, plural, one {{count} failed} other {{count} failed}}",
  "checksCard.unresolved": "{count, plural, one {{count} unresolved} other {{count} unresolved}}",
  "checksCard.unmeasured": "{count, plural, one {{count} unresolved} other {{count} unresolved}} (no measurement)",
  "checksCard.failedLabel": "Failed · <name>{label}</name>",
  "checksCard.moreFailed": "{count, plural, one {{count} more failed} other {{count} more failed}}",
  "checksCard.unfinished": "Unresolved · Checks stopped before this simulation finished.",
  "checksCard.dotScale": "1 dot ≈ {count, plural, one {# message} other {# messages}}",
  // Compare two of the simulations that just played, A and B.
  "checksCard.compare": "Compare runs",
  "checksCard.runA": "Run A",
  "checksCard.runB": "Run B",
  "checksCard.destination": "Destination",
  "checksCard.completed": "Completed simulations",
  "checksCard.unavailable": "Unavailable",
  "checksCard.time": "Time (s)",
  "checksCard.perDot": "Messages / dot",
  "checksCard.drops": "Drops at all nodes",
  "checksCard.dropRate": "Drops at all nodes / s",
  "checksCard.unread": "Unread at end",
  "checksCard.processedRate": "Processed / s",
  "checksCard.p95": "Approx. p95 latency (ms)",
  "checksCard.samplingDiffers": "Sampling differs and can change the results.",
  "checksCard.ratesNote":
    "Rates include idle time. A failed request can count at several nodes and on each retry. Drops include planned losses, but not requests turned away by a limit.",
  "checksCard.latencyNote":
    "About 95% of successful deliveries finished processing here within this time of being sent. The time includes waits and retries, but not the time dots spend moving on screen, or unfinished work.",
  "checksCard.noLatencyNote":
    "To compare p95, use an asynchronous path to a destination that isn't a cache, with samples covering both runs. Durations and messages per dot must match.",
  "checksCard.unreadNote": "Unread messages are counted at brokers that have no reader.",
  "checksCard.processedNote":
    "Processed counts work at the selected destination. Retries and redeliveries can count again.",
  "checksCard.noShared": "No shared destination to compare.",
  "checksCard.firstEight": "Only the first eight eligible destinations per run are compared.",

  // Deploying a new version of a component in a simulation (src/live/deploy). "Version" is always a version of its code.
  // An "instance" is one running copy of the component. {name} is the component's name.
  "deploy.title": "Deploy a new version of <strong>{name}</strong>",
  "deploy.submit": "Deploy",
  "deploy.strategy": "How it goes out",
  // The four usual ways to replace a running version, as deployment tools name them.
  "deploy.rolling": "Rolling",
  "deploy.canary": "Canary",
  "deploy.blueGreen": "Blue-green",
  "deploy.allAtOnce": "All at once",
  "deploy.undoNow": "Roll back now",
  "deploy.rollingHint": "A few instances at a time.",
  "deploy.canaryHint": "A small share of requests first, then the rest.",
  "deploy.blueGreenHint": "A full second set starts, then takes every request.",
  "deploy.allAtOnceHint": "Every instance stops, then the new ones start. It is down in between.",
  "deploy.trafficHint": "It has no instances to replace, so every request moves at once.",
  "deploy.undoHint": "Goes back to the old version, if a new one is out or on its way.",
  "deploy.speed": "The new version is",
  "deploy.sameSpeed": "As fast as the old one",
  // A choice after "The new version is". {factor} is 2, 5 or 10.
  "deploy.slower": "{factor}× slower",
  // The last choice after "The new version is": its instances start and never get ready to work.
  "deploy.neverReady": "Never ready",
  "deploy.failures": "Requests it fails",
  "deploy.noFailures": "None",
  "deploy.rollback": "Roll back when it fails",
  "deploy.never": "Never",
  // A choice after "Roll back when it fails". {percent} is like "5%": a share of the new version's requests.
  "deploy.moreThan": "More than {percent}",
  // The new version is compared with the old one. The choices after it: "More than 1.5× as long", "Never".
  "deploy.rollbackSlow": "Roll back when it takes",
  "deploy.longer": "More than {factor}× as long",
  // For a version whose instances never get ready. The choices after it: "10 s", "30 s", "Never".
  "deploy.deadline": "Roll back when it isn't ready after",
  "deploy.more": "More settings",
  // Labels of number fields; the unit is in brackets, "s" for seconds. How long the new version is watched before it is
  // judged, or before the rest follow it.
  "deploy.watch": "Watch it for (s)",
  // A canary can grow in steps: 5% of requests, then 25%, then 50%, then all. Each is watched before the next one.
  "deploy.watchStep": "Watch each step for (s)",
  "deploy.steps": "Canary steps",
  "deploy.oneStep": "One, then the rest",
  // {shares} is a list like "5%, 25%, and 50%".
  "deploy.thenRest": "{shares}, then the rest",
  // {percent} is "10%": 10% of requests, then 20%, then 30%, up to all.
  "deploy.evenSteps": "{percent} more each time",
  "deploy.ownSteps": "Your own…",
  "deploy.ownShares": "Share at each step (%)",
  // Under that field when what was typed can't be used.
  "deploy.ownProblem": "Up to 20 rising numbers from 1 to 99, like 5, 25, 50",
  "deploy.byRequest": "It gets exactly that share of requests, and at least one instance runs it.",
  // The component reads from a queue, which gives every instance the same: 1 new one among 3 old ones gets 25%,
  // whatever share was asked for. {shares} is "25%", or a list like "25%, 33%, and 50%".
  "deploy.byInstance": "A queue gives every instance the same, so with whole instances it really gets {shares}.",
  // "It" is the new version.
  "deploy.slowMeans":
    "Slow means the time that 95% of its requests stay under, next to the old version's. That takes 20 requests to tell.",
  // How long one instance takes until it is ready.
  "deploy.start": "An instance starts in (s)",
  "deploy.startOwn": "Instances start in the time set under its compute resources.",
  // The share of requests a canary gets while it is watched.
  "deploy.share": "Canary share (%)",
  // How many instances more than usual may exist while old ones are replaced ("max surge" in Kubernetes).
  "deploy.surge": "Extra instances (%)",
  // How many fewer than usual may be ready meanwhile ("max unavailable" in Kubernetes).
  "deploy.unavailable": "Instances that may be missing (%)",
  "deploy.simulated": "Times are simulated. Real rollouts usually watch for minutes.",
  // On the component while two versions run. {fresh} of {total} instances run the new version; {share} is its share of
  // requests, like "10%".
  "deploy.chipInstances": "New {fresh, number} of {total, number} · {share}",
  "deploy.chipTraffic": "New version · {share}",
  // Every old instance has stopped and no new one is ready yet.
  "deploy.chipStarting": "New version starting",
  // The old version is coming back. {fresh} instances still run the new one.
  "deploy.chipUndoing": "Rolling back · {fresh, plural, one {# still new} other {# still new}}",
  "deploy.chipOut": "New version is out",
  "deploy.chipBad": "New version stayed",
  "deploy.chipUndone": "Rolled back",
  "deploy.chipSlow": "Rolled back: too slow",
  "deploy.chipStuck": "Rolled back: never ready",
  // One of the lines above, and what share of the new version's requests failed, like "50%".
  "deploy.chipErrors": "{words} · {percent} errors",
  // The chip in full, for screen readers and as hover text.
  "deploy.chipServed":
    "The new version handled {served, plural, one {# request} other {# requests}} and failed {failed, number}.",
  "deploy.statusOut": "{name}: a new version is going out",
  "deploy.statusUndoing": "{name}: rolling back the new version",
  "deploy.statusDone": "{name}: the new version is out",
  // A canary's hover text goes on with this. {at} and {total} are whole numbers.
  "deploy.chipStep": "Step {at, number} of {total, number}.",
  "deploy.statusUndone": "{name}: the old version is back",
  "deploy.statusSlow": "{name}: the old version is back, because the new one was too slow",
  "deploy.statusStuck": "{name}: the old version is back, because the new one never got ready",
  // The story at the end of a run. {seconds} is a number like "5" or "5.4".
  "deploy.storyMet":
    "{served, plural, =0 {No request met the new version} one {# request met the new version} other {# requests met the new version}}",
  "deploy.storyFailed": "{failed, plural, =0 {None failed there} one {# failed there} other {# failed there}}",
  // Requests the component failed while it lasted that never met the new version: it was down, or full.
  "deploy.storyOthers":
    "{count, plural, one {# more request failed at the component meanwhile} other {# more requests failed at the component meanwhile}}",
  // Messages lost elsewhere that those failed requests don't explain. {name} is a component.
  "deploy.storyElsewhere": "{count, plural, one {# message lost at {name}} other {# messages lost at {name}}}",
  "deploy.storyNoticed": "Noticed after {seconds} s",
  // {fresh} and {old} are milliseconds: what 95% of each version's requests stayed under.
  "deploy.storySlow":
    "Noticed after {seconds} s because it was slow: 95% of its requests took up to {fresh} ms, the old version's up to {old} ms",
  "deploy.storyStuck": "Given up after {seconds} s because it never got ready",
  "deploy.storyNeverReady": "It never got ready, and nothing was set to roll it back",
  "deploy.storyNeverSlow": "It was never slow enough to roll back",
  "deploy.storyUnjudged": "It had too few requests to tell whether it is slow",
  "deploy.storyNeverNoticed": "Its errors never passed the limit",
  "deploy.storyNoLimit": "Nothing was set to roll it back",
  "deploy.storyUndone": "The old version was back after {seconds} s",
  "deploy.storyUndoneAtOnce": "The old version was back at once",
  "deploy.storyOut": "Fully out after {seconds} s",
  "deploy.storyUnfinished": "Still going out when the run ended",
  "deploy.storyUndoing": "Still rolling back when the run ended",
  // A second new version went out over this one.
  "deploy.storyReplaced": "Another version replaced it after {seconds} s",
  "deploy.compare": "Compare strategies",
  "deploy.comparing": "Playing the same run with each strategy…",
  // Said to screen readers when the table has come.
  "deploy.compareReady": "The comparison is ready",
  "deploy.compareCaption": "The same run with each strategy",
  // {seconds} counts from the start of the deployment: every strategy was played for as long.
  "deploy.compareCaptionFor": "The same run with each strategy, for {seconds} s",
  "deploy.compareStrategy": "Strategy",
  "deploy.compareMet": "Met the new version",
  // Requests the component failed, whichever version had them, and those it refused while nothing was running.
  "deploy.compareFailedThere": "Failed, downtime included",
  // Requests whose caller stopped waiting for an answer from this component.
  "deploy.compareGaveUp": "Callers gave up",
  "deploy.compareUndone": "Undone after",
  "deploy.compareSeconds": "{seconds} s",
  // In the column "Undone after": after how long, and why.
  "deploy.compareSlow": "{seconds} s, too slow",
  "deploy.compareStuck": "{seconds} s, never ready",
  // In the column "Undone after": the new version stayed.
  "deploy.compareNotUndone": "Not undone",
  "deploy.compareUnjudged": "Not undone, too few requests to judge",
  // A row: the canary with one step, beside the one with several.
  "deploy.compareOneStep": "Canary, one step",
  // The row of the strategy this run used. {strategy} is its name, like "Canary".
  "deploy.thisRun": "{strategy} <small>(this run)</small>",
  "deploy.compareFailed": "This run is too big to play again here.",
  // The headline of the report about a deployment made by hand, when it cost nothing.
  "deploy.headUndone": "Rolled back after {seconds} s",
  "deploy.headOut": "New version out after {seconds} s",
  "deploy.headStayed": "The new version stayed",
  // Traffic from a CSV file (src/traffic): someone's own requests over time become the traffic stages of a simulation.
  // A "stage" is one straight stretch of the traffic curve, as in the simulation editor. {rate} is like "312/s", {time}
  // and {from} a date or a clock time, {length} and {play} a duration ("24 hours"), {total} a short number ("8.6M").
  "trafficImport.title": "Traffic from a CSV file",
  "trafficImport.choose": "Choose a CSV file",
  "trafficImport.dropHint":
    "Or drop one here. It needs a column with times and a column with requests, like the exports of Grafana, CloudWatch, Datadog, Prometheus tools and spreadsheets.",
  "trafficImport.onDevice": "The file is read on this device and isn't kept. Only the stages are saved.",
  "trafficImport.reading": "Reading {name}…",
  "trafficImport.another": "Choose another file",
  "trafficImport.rows": "{count, plural, one {{count, number} row} other {{count, number} rows}}",
  // From the first time in the file to the last.
  "trafficImport.range": "{from} to {to}",
  "trafficImport.noDiagram": "Open a diagram with a source first, then drop the file on it.",
  // Why a file can't be used.
  "trafficImport.tooBig": "This file is too large. The limit is {size}.",
  "trafficImport.unreadable": "Couldn't read this file.",
  "trafficImport.empty": "This file is empty.",
  "trafficImport.oneColumn": "This file has only one column. It needs a column with times and a column with requests.",
  "trafficImport.noTimes": "No column in this file holds times.",
  "trafficImport.noNumbers": "No column in this file holds numbers beside a time.",
  "trafficImport.oneRow": "There's only one time with a number. A curve needs at least two.",
  "trafficImport.sameTime": "Every number in this file has the same time. Is another column the time?",
  "trafficImport.tooLong":
    "The times are too far apart for their number. Is one of them wrong, or another column the time?",
  "trafficImport.manySeries": "This file has a different text in almost every row, so it can't be split into series.",
  // The file has one row for each series, with the times as the columns' names.
  "trafficImport.sideways":
    "This file has its times beside each other in one row. It needs a row for each time, with a column for the times and a column for the requests. A spreadsheet can swap rows and columns.",
  "trafficImport.allZero": "Every number is zero, so there's nothing to play. Is another column the requests?",
  // Labels of the choices, each before a menu of the file's columns.
  "trafficImport.time": "Time",
  "trafficImport.timeFormat": "Times are",
  "trafficImport.dayFirst": "Day first (30/05/2024)",
  "trafficImport.monthFirst": "Month first (05/30/2024)",
  "trafficImport.sinceEpoch":
    "{unit, select, ms {Milliseconds since 1970} us {Microseconds since 1970} ns {Nanoseconds since 1970} other {Seconds since 1970}}",
  // How a spreadsheet stores a date: the number of days since 1900.
  "trafficImport.sheetDays": "A spreadsheet's day numbers",
  "trafficImport.fromStart": "Seconds from the start",
  "trafficImport.minutesFromStart": "Minutes from the start",
  "trafficImport.msFromStart": "Milliseconds from the start",
  "trafficImport.hoursFromStart": "Hours from the start",
  "trafficImport.daysFromStart": "Days from the start",
  "trafficImport.timeOfDay": "Times of day",
  "trafficImport.compactDates": "Dates without separators (20240530)",
  // Questions, each above its possible answers. {example} is copied from the file.
  "trafficImport.whichDate": "Which date is it?",
  // {example} is a date as the file writes it, 12/01/2026; the two others are that date in words: December 1, January 12.
  "trafficImport.mayBeDate": "{example} may be {monthFirst} or {dayFirst}.",
  "trafficImport.whichUnit": "What do the times count?",
  "trafficImport.mayBeUnit": "The file doesn't say what “{example}” is in its times.",
  "trafficImport.requests": "Requests",
  // In the menu of columns: none of them holds the requests.
  "trafficImport.noColumn": "No column",
  // A column without a name, by its letter in a spreadsheet; and one whose name another column has too.
  "trafficImport.column": "Column {letter}",
  "trafficImport.sameName": "{name} (column {letter})",
  "trafficImport.allColumns": "All {count, number} columns added up",
  // For a file with several rows per time, one for each series (a region, a server).
  "trafficImport.series": "Series",
  "trafficImport.allSeries": "All {count, number} added up",
  // {example} is a number as the file writes it, "1,234": the two answers are 1,234 and 1.234.
  "trafficImport.decimal": "“{example}” means",
  "trafficImport.mayBeDecimal": "Nothing else in this column says which, and the two are 1,000 times apart.",
  "trafficImport.counts": "What do the numbers count?",
  // {sign} is copied from the file, a unit or a column's name: "req/s".
  "trafficImport.sign": "The file says “{sign}”.",
  // {example} is the column's highest number, as the file writes it.
  "trafficImport.unsure":
    "The file doesn't say what “{example}” counts, and the wrong choice can be off by 60 times or more. Which peak looks like your traffic?",
  "trafficImport.whichRequests": "What is one request?",
  "trafficImport.noRequests":
    "No column looks like a number of requests. In an access log or a list of orders, each row is one.",
  "trafficImport.perSecond": "Requests per second",
  "trafficImport.perMinute": "Requests per minute",
  "trafficImport.perHour": "Requests per hour",
  "trafficImport.perWindow": "Requests per {time}",
  "trafficImport.perRow": "Requests in each row ({time})",
  // A counter that is never set back: each row holds all requests so far.
  "trafficImport.running": "A running total that only grows",
  // {time}: the rows are counted in steps this long, "30 seconds".
  "trafficImport.eachRow": "Each row is one request (counted every {time})",
  // What the choice above would mean, beside each.
  "trafficImport.result": "Peak {rate}, {total} in all",
  "trafficImport.gaps":
    "{count, plural, one {{count, number} gap, {time} long.} other {{count, number} gaps, the longest {time}.}}",
  "trafficImport.gapsAre": "Gaps are",
  "trafficImport.gapLine": "A straight line",
  "trafficImport.gapZero": "No traffic",
  "trafficImport.skipped":
    "{count, plural, one {{count, number} row without a time was skipped.} other {{count, number} rows without a time were skipped.}}",
  "trafficImport.negative":
    "{count, plural, one {{count, number} number below zero was read as zero.} other {{count, number} numbers below zero were read as zero.}}",
  // The first or last row of an export often counts only the minutes until it was made.
  "trafficImport.leftOut":
    "{count, plural, one {{count, number} row at the start or end covers less time than the others, and the file doesn't say how much. It was left out.} other {{count, number} rows at the start and end cover less time than the others, and the file doesn't say how much. They were left out.}}",
  // Daylight saving time starts or ends in the file.
  "trafficImport.clockChange":
    "The clocks change in this file. The hour that comes twice or not at all is counted as it was.",
  // The rate is above what a simulation can have, so it can't be played.
  "trafficImport.tooFast":
    "The highest rate is {rate}, and a simulation can play {limit} at most. Do the numbers count something else?",
  // Read out by a screen reader after a choice changes the result. {play} is a length: "2 minutes".
  "trafficImport.summary":
    "Ready to play in {play}. The highest rate is {rate}, and on average the stages are {percent} off your file.",
  // The chart: the file's curve and the stages drawn over it.
  "trafficImport.file": "Your file",
  "trafficImport.stages": "Stages",
  "trafficImport.chart":
    "{count, plural, one {Your file and the {count, number} stage it becomes. The highest rate is {rate}, at {time}.} other {Your file and the {count, number} stages it becomes. The highest rate is {rate}, at {time}.}}",
  "trafficImport.point": "{time}: file {rate}, stages {stages}",
  // How well the stages match, under the chart. The average rate is kept however short the run is.
  "trafficImport.fit":
    "On average the stages are {percent} off your file. Its highest rate and its average rate are kept.",
  "trafficImport.fitPeakLost":
    "On average the stages are {percent} off your file. Its average rate is kept, but its highest, {rate}, is too short to show in this run: the stages reach {stages}.",
  "trafficImport.playIn": "Play it in",
  "trafficImport.shorter": "{play}, {times} times shorter",
  "trafficImport.realLength": "{play}, its real length",
  "trafficImport.busiest": "The busiest {play}, at real length",
  // One plain sentence: what the chosen length means for the result.
  "trafficImport.shorterMeans":
    "The rates stay real, but {length} pass in {play}: a backlog has far less time to build up, while autoscaling, cooldowns and timeouts keep their normal length. For those, play the busiest part at real length.",
  "trafficImport.shorterFileMeans":
    "The rates stay real, but {length} pass in {play}: a backlog has less time to build up, while autoscaling, cooldowns and timeouts keep their normal length.",
  "trafficImport.realMeans":
    "Rates and times are both real, so backlogs, autoscaling and timeouts have the time they'd really have.",
  "trafficImport.busiestMeans":
    "From {from}. Rates and times are both real, so backlogs, autoscaling and timeouts have the time they'd really have. The run starts with empty queues.",
  "trafficImport.startsAt": "Starts at",
  "trafficImport.play": "Play it",
  "trafficImport.use": "Use these stages",
  // Saved in the diagram: the new simulation's title, its traffic, its description and the notes it shows while it plays.
  "trafficImport.simulationTitle": "Traffic at {name}",
  // The same source has one already: its number, from 2.
  "trafficImport.simulationTitleAgain": "Traffic at {name} {number, number}",
  "trafficImport.trafficLabel": "From a CSV file",
  "trafficImport.aboutShorter":
    "{length} from a CSV file, from {from}, played in {play}: {times} times shorter, at the same rates. Backlogs have less time to build up than they really would.",
  "trafficImport.aboutReal": "{length} from a CSV file, from {from}, at its real length.",
  "trafficImport.aboutBusiest": "The busiest {play} of {length} from a CSV file, from {from}, at real length.",
  "trafficImport.noteShorter":
    "{length} of traffic in {play}. The rates are real, but a backlog has {times} times less time to build up.",
  "trafficImport.noteReal": "{play} of traffic from {from}, at its real length.",
  "trafficImport.notePeak": "The busiest moment: {rate} at {time}.",
  "trafficImport.added": "Added “{name}”.",

  // Live: the simulation editor (src/live/SimPanel.tsx). A simulation is saved traffic, a timeline and expectations.
  // Field labels with "(s)" are in seconds, "(/s)" in messages per second.
  "simPanel.title": "Simulations",
  "simPanel.all": "All simulations",
  "simPanel.edit": "Edit simulation",
  "simPanel.new": "New simulation",
  // Beside a simulation with changes that aren't saved yet.
  "simPanel.unsaved": "unsaved",
  "simPanel.picking":
    "Click a node on the canvas for <b>{target, select, traffic {the traffic start} focus {the note's focus} other {this step}}</b>",
  "simPanel.name": "Name this simulation",
  "simPanel.traffic": "Traffic",
  "simPanel.addTraffic": "Add traffic",
  // Under a traffic entry's shape: its stages from a file of times and requests.
  "simPanel.fromCsv": "From a CSV file…",
  "simPanel.timeline": "Timeline",
  "simPanel.timelineHint": "Notes, outages and changes over time",
  "simPanel.expectations": "Expectations",
  "simPanel.expectationsHint": "What must hold true",
  "simPanel.addExpectation": "Add expectation",
  "simPanel.detailsHint": "Description, seed and length",
  "simPanel.descriptionHint": "What question does this answer?",
  // The number that makes a random run repeatable.
  "simPanel.seed": "Seed",
  "simPanel.stopAfter": "Stop after (s)",
  // Leave the field empty to stop when no message is left ("drains").
  "simPanel.stopAfterHint": "Empty: once every message is handled",
  "simPanel.id": "Id",
  "simPanel.delete": "Delete this simulation (undoable)",
  "simPanel.restart": "Restart this simulation",
  "simPanel.play": "Play this simulation now",
  // Buttons that play a simulation.
  "simPanel.run": "Run",
  "simPanel.runAgain": "Run again",
  "simPanel.runName": "Run {name}",
  // The bold part is the menu item liveView.stormHere.
  "simPanel.empty":
    "No simulations yet. Right-click a node and choose <b>Start a storm here…</b>, or create one from scratch.",
  // One line, what a simulation contains: "2 traffic profiles · 3 steps · 1 check". Steps are on its timeline; a check
  // is one of its expectations.
  "simPanel.trafficCount": "{count, plural, one {{count} traffic profile} other {{count} traffic profiles}}",
  "simPanel.stepCount": "{count, plural, one {{count} step} other {{count} steps}}",
  "simPanel.checkCount": "{count, plural, one {{count} check} other {{count} checks}}",
  "simPanel.chooseNode": "Choose a node…",
  // {name}: a node's id that is no longer in the diagram.
  "simPanel.missing": "{name} (missing)",
  "simPanel.pick": "Pick on the canvas",
  "simPanel.trafficNumber": "Traffic {number}",
  "simPanel.removeTraffic": "Remove traffic",
  // The node where this traffic starts.
  "simPanel.startsAt": "Starts at",
  // Messages spread over this many seconds.
  "simPanel.over": "Over (s)",
  "simPanel.shapeTiming": "Shape and timing",
  // The shape of traffic over time.
  "simPanel.burst": "Burst",
  "simPanel.constant": "Constant",
  "simPanel.ramp": "Ramp",
  "simPanel.spike": "Spike",
  // The time it happens.
  "simPanel.at": "At (s)",
  "simPanel.rate": "Rate (/s)",
  // The time it starts, then how long it lasts.
  "simPanel.from": "From (s)",
  "simPanel.for": "For (s)",
  "simPanel.base": "Base (/s)",
  "simPanel.peak": "Peak (/s)",
  "simPanel.peakAt": "Peak at (s)",
  "simPanel.peakFor": "Peak for (s)",
  "simPanel.total": "Total (s)",
  "simPanel.startRate": "Start rate (/s)",
  // One stage of a ramp, with its two number fields: "[2] s to [40] /s", 2 seconds to reach 40 messages per second. Put
  // the words, and the fields, in your order. The words inside <time> and <rate> are never shown: the fields take their
  // place.
  "simPanel.stage": "<time>time</time><unit>s to</unit><rate>rate</rate><unit>/s</unit>",
  // How traffic arrives over time: a burst, a constant rate, a ramp or a spike. Not a geometric shape.
  "simPanel.trafficShape": "Shape",
  // A node's setting that a step of the simulation changes. A failure rate of 0.05 is 5%.
  "simPanel.propertyName":
    "{key, select, latencyMs {Latency (ms)} concurrency {Concurrency} failureRate {Failure rate (0 to 1)} partitions {Partitions} ratePerSec {Rate (/s)} other {Max deliveries}}",
  "simPanel.stageSeconds": "Stage seconds",
  "simPanel.stageRate": "Target rate",
  "simPanel.removeStage": "Remove stage",
  "simPanel.addStage": "+ Stage",
  "simPanel.burstSummary": "{count, plural, one {{count} message over {time}} other {{count} messages over {time}}}",
  // {rate}, {peak} and each of {rates} come with their unit: "20/s".
  "simPanel.constantSummary": "{rate} for {time}, from {start}",
  // {rates}: "20/s → 40/s".
  "simPanel.rampSummary": "Ramps from {rate} through {rates}",
  "simPanel.spikeSummary": "{rate} with a {peak} spike at {time}",
  // {total} is {count} as shown ("1.2k").
  "simPanel.sparkline":
    "{count, plural, one {Rate peaks at {rate}, about {total} message} other {Rate peaks at {rate}, about {total} messages}}",
  "simPanel.sparkPeak": "peak {rate}",
  "simPanel.sparkTotal": "≈ {count, plural, one {{total} message} other {{total} messages}}",
  // What a timeline step does. A setting is one of the node's: its replicas, its failure rate.
  "simPanel.setStatus": "Set status",
  "simPanel.changeProp": "Change setting",
  "simPanel.inject": "Inject",
  "simPanel.trace": "Trace a message",
  // The unit after a number field: seconds.
  "simPanel.seconds": "s",
  "simPanel.time": "Time (s)",
  "simPanel.action": "Action",
  "simPanel.removeStep": "Remove step",
  "simPanel.noteHint": "What should the audience notice?",
  "simPanel.addFocusNode": "Add a focus node",
  // Focus: the nodes a note points the audience at.
  "simPanel.addFocus": "+ Focus…",
  "simPanel.pickFocus": "Pick focus on the canvas",
  "simPanel.pause": "Pause until the presenter continues",
  "simPanel.targetNode": "Target node",
  "simPanel.target": "Target",
  "simPanel.status": "Status",
  // A node's status: not running, holding its messages, or running.
  "simPanel.down": "down",
  "simPanel.paused": "paused",
  "simPanel.up": "up",
  "simPanel.property": "Property",
  "simPanel.value": "Value",
  // In an empty box, for a message's type.
  "simPanel.type": "type",
  "simPanel.expectationHint": "What must hold?",
  "simPanel.liveValue": "Live value from the current run",
  "simPanel.removeExpectation": "Remove expectation",
  "simPanel.metricNode": "Metric node",
  "simPanel.wholeSystem": "Whole system",
  // A metric: messages in the whole system right now.
  "simPanel.inSystem": "in system",
  // Metrics an expectation compares: counts of messages at a node.
  "simPanel.processed": "processed",
  "simPanel.backlog": "backlog",
  "simPanel.lag": "lag",
  "simPanel.inFlight": "in flight",
  "simPanel.failed": "failed",
  "simPanel.deadLettered": "dead-lettered",
  "simPanel.dropped": "dropped",
  "simPanel.blocked": "blocked",
  "simPanel.throughput": "throughput",
  // The first choice in a list of consumer groups: the highest lag that any of them has.
  "simPanel.maxOfGroups": "max of groups",
  "simPanel.comparison": "Comparison",
  // When an expectation is checked.
  "simPanel.when": "When",
  "simPanel.atEnd": "at the end",
  "simPanel.always": "always",
  "simPanel.eventually": "at some point",
  "simPanel.atTime": "at a set time",
  // Where a problem is: "Traffic 1: Rate (/s)". {field} is one of the field labels above.
  "simPanel.trafficField": "Traffic {number}: {field}",
  "simPanel.timelineField": "Timeline {number}: {field}",
  "simPanel.expectationField": "Expectation {number}: {field}",
  "simPanel.stageSecondsNumber": "Stage {number} seconds",
  "simPanel.stageRateNumber": "Stage {number} target rate (/s)",
  "simPanel.missingNode":
    "{what, select, start {Start} focus {Focus} target {Target} other {Metric}} node “{id}” isn't in this diagram.",
  "simPanel.needsTitle": "Give the simulation a title.",
  "simPanel.nothingSends": "Nothing sends messages yet. Add a traffic profile.",
  "simPanel.sendsNothing": "This profile sends no messages.",
  "simPanel.negativeTime": "Time must be zero or more.",
  "simPanel.notANumber": "Value must be a number.",
  "simPanel.sharedId": "Two traffic profiles share an id.",
  // Live view's own chrome: the control bar, its "⋯" menu, the right-click menu, badges and cards.
  "liveView.pauseSlow": "Pause the slow motion (Space)",
  "liveView.playSlow": "Play the slow motion (Space)",
  "liveView.replaySlow": "Replay the slow motion from the start",
  // Play it again from the start (a recorded slow motion).
  "liveView.replay": "Replay",
  // Playback, like the button of a video player. Pausing a service is liveView.pauseNode.
  "liveView.pause": "Pause",
  "liveView.play": "Play",
  "liveView.playAgain": "Play again",
  "liveView.pauseKey": "Pause (Space)",
  "liveView.playKey": "Play (Space)",
  // The story stopped at a note; this button carries on.
  "liveView.continue": "Continue",
  "liveView.continueKey": "Continue (Space)",
  "liveView.restart": "Restart",
  // The run starts over with the same random numbers, so it plays out the same way.
  "liveView.restartSeed": "Restart (same seed)",
  "liveView.slowPace": "Slow motion pace",
  "liveView.speedHint":
    "Playback speed. Slower speeds draw fewer dots so each one is easy to follow; counts stay exact.",
  "liveView.chooseSimulation": "Choose a saved simulation, or free play",
  // The live view without a saved simulation: you send messages yourself.
  "liveView.freePlay": "Free play",
  // A simulation in the picker that isn't saved yet.
  "liveView.unsavedTitle": "{title} (unsaved)",
  // Opens the panel with the traffic rates, replicas and other values the run uses.
  "liveView.inputs": "Inputs",
  // Tooltip of the clock: the run's whole length, "of 1:05".
  "liveView.ofTotal": "of {time}",
  "liveView.moreControls": "More live controls",
  // The three ways to pick which message to trace.
  "liveView.traceSlowmo": "Next message, in slow motion",
  "liveView.traceNext": "Next message",
  "liveView.traceSlowest": "Slowest so far",
  "liveView.traceDeadLettered": "One that dead-lettered",
  "liveView.continuousTraffic": "Continuous traffic",
  // Slow motion: jump to the message's next move between two nodes.
  "liveView.nextHop": "Next hop",
  "liveView.stepQuarter": "Step ¼ second",
  "liveView.eventLog": "Event log",
  "liveView.traceMessage": "Trace a message",
  "liveView.recordVideo": "Record video…",
  "liveView.editSimulation": "Edit this simulation",
  "liveView.simulations": "Simulations…",
  // Menu command: send messages into a node by hand.
  "liveView.inject": "Inject",
  "liveView.injectMessages": "{count, plural, one {{count} message} other {{count} messages}}",
  "liveView.injectCustom": "Custom…",
  "liveView.traceFromHere": "Trace next message from here",
  "liveView.slowFromHere": "Watch one message in slow motion from here",
  // A storm: a sudden burst of messages.
  "liveView.stormHere": "Start a storm here…",
  "liveView.behaviour": "Behaviour",
  // Stop a node from taking messages (they wait), and let it go on.
  "liveView.pauseNode": "Pause",
  "liveView.resume": "Resume",
  // Network devices in a pair or cluster: take one unit out of service.
  "liveView.failActive": "Fail the active unit",
  "liveView.failOne": "Fail one unit",
  "liveView.restoreUnits": "Bring back every unit ({count})",
  "liveView.concurrency": "Concurrency",
  "liveView.workers": "{count, plural, one {{count} worker} other {{count} workers}}",
  "liveView.showNodeEvents": "Show events for this node",
  "liveView.saveTweaks": "Save live changes to diagram",
  "liveView.highlightPath": "Highlight this path",
  // {count} messages.
  "liveView.injectSources":
    "{count, plural, one {Inject {count} at every entry point} other {Inject {count} at every entry point}}",
  "liveView.replayTrace": "Slow motion: replay this trace",
  "liveView.endTrace": "End trace",
  "liveView.events": "Events",
  "liveView.eventsFilter": "Filter by node",
  "liveView.allNodes": "All nodes",
  "liveView.closeEvents": "Close event log",
  // {messages} is {count} as shown ("2.5", "1.2k").
  "liveView.eventScale":
    "{count, plural, other {Each event is one dot, about {messages} messages. Counters show every message.}}",
  "liveView.noEventsAt": "Nothing has happened at {name} yet.",
  "liveView.noEvents": "No events yet.",
  // Very short words in the event log's narrow second column: a message came in, was dropped, was blocked.
  "liveView.eventIn": "in",
  "liveView.eventDrop": "drop",
  "liveView.eventBlocked": "blocked",
  "liveView.eventFallback": "fallback",
  // The event log's lines: what happened at a node to one message, "Payments: received OrderPlaced #42". Keep {node}, a
  // colon, then a short form that agrees with neither name: their gender and number aren't known. Where a participle
  // would have to agree, use a noun or an impersonal form ("reception of", "se recibió").
  "liveView.logInject": "{node}: injected {message}",
  "liveView.logDeliver": "{node}: received {message}",
  "liveView.logProcess": "{node}: processed {message}",
  "liveView.logFail": "{node}: failed {message}",
  "liveView.logRetry": "{node}: retried {message}",
  "liveView.logDeadLetter": "{node}: dead-lettered {message}",
  "liveView.logDrop": "{node}: dropped {message}",
  "liveView.logReject": "{node}: rejected {message}",
  "liveView.logBlock": "{node}: blocked {message}",
  // A call from {node} failed, so it answered {message} with something it already had: a cached value or a default.
  "liveView.logFallback": "{node}: answered {message} from a fallback",
  // A node's own event: "Payments: paused". {detail} is one of the lines below, from liveView.logStandby on.
  "liveView.logState": "{node}: {detail}",
  // A limit one message ran into: "Payments: OrderPlaced #42 (call depth limit)".
  "liveView.logStatusOf": "{node}: {message}",
  // A log line and its reason or details.
  "liveView.logDetail": "{line} ({detail})",
  // Details of a log line: in brackets after it, or after a node's name and a colon.
  "liveView.logAttempt": "attempt {count}",
  "liveView.logDeliveries": "{count, plural, one {{count} delivery} other {{count} deliveries}}",
  "liveView.logDeliveriesKept":
    "{count, plural, one {{count} delivery; built-in dead-letter queue} other {{count} deliveries; built-in dead-letter queue}}",
  "liveView.logDenyRule": "deny rule to {name}",
  // {left} is how many units still work, of {total}, while traffic moves to the standby.
  "liveView.logStandby":
    "{left, plural, one {failing over to the standby ({left} of {total} units left)} other {failing over to the standby ({left} of {total} units left)}}",
  // {wait} is a number of milliseconds. {reason} is a status code such as 503, or "timed out".
  "liveView.logCallRetry": "{name}: attempt {attempt}/{max} after {wait} ms, {reason}",
  // Why a call to the node {name} failed, so that its caller answered from a fallback. "An outgoing call": one that {name}
  // made itself. "Shed": turned away, as too many were waiting.
  "liveView.logFallbackCause":
    "{cause, select, down {{name}: down} upstream {{name}: an outgoing call timed out} shed {{name}: request shed} quota {{name}: throttled} timeout {{name}: timed out} breaker {{name}: breaker open} other {{name}: failed}}",
  // The circuit breaker on the calls to the node {to}; the line starts with the caller: "Orders: breaker to Payments
  // opened". Testing: it lets a few calls through to see whether they succeed.
  "liveView.logBreakerOpened": "breaker to {to} opened",
  "liveView.logBreakerTesting": "breaker to {to} testing",
  "liveView.logBreakerClosed": "breaker to {to} closed",
  "liveView.logBreakerFailing": "{percent} failing over {seconds} s",
  "liveView.logBreakerProbes": "probes inconclusive",
  "liveView.logTrafficBudget": "continuous traffic budget reached; restart to continue",
  "liveView.logRetryCap": "retries stopped at 10 attempts per call",
  "liveView.logCallDepth": "call depth limit",
  "liveView.logOpenCalls": "open call limit reached",
  "liveView.logCachePurge": "cache purge",
  "liveView.logCacheDeploy": "cache deploy",
  // A node's state, after its name: working, stopped, or paused.
  "liveView.logUp": "up",
  // A new version of a component: what the event log says about it, after the component's name.
  "liveView.logDeployStarted": "a new version is going out",
  "liveView.logDeployNoticed": "the new version fails too much, rolling back",
  "liveView.logDeploySlow": "the new version is too slow, rolling back",
  "liveView.logDeployStuck": "the new version never got ready, rolling back",
  // A canary that grows in steps gets its next, larger share of requests.
  "liveView.logDeployStep": "the canary goes on to its next step",
  // The headline of a finished run, like fault.deployUndone. {count} is 0 when no request failed.
  "liveView.deploySlow":
    "{count, plural, =0 {Rolled back after {seconds} s because it was slow} one {Rolled back after {seconds} s because it was slow: # request failed at {name}} other {Rolled back after {seconds} s because it was slow: # requests failed at {name}}}",
  "liveView.deployStuck":
    "{count, plural, =0 {Rolled back after {seconds} s because it never got ready} one {Rolled back after {seconds} s because it never got ready: # request failed at {name}} other {Rolled back after {seconds} s because it never got ready: # requests failed at {name}}}",
  "liveView.logDeployUndoing": "rolling back the new version",
  "liveView.logDeployOut": "the new version is out",
  "liveView.logDeployUndone": "the old version is back",
  "liveView.logDown": "down",
  "liveView.logPaused": "paused",
  // Why a message was lost, in lower case: "Dropped: link cut", "dropped: node down".
  "liveView.lostLink": "link cut",
  "liveView.lostNode": "node down",
  "liveView.lostProcessing": "processing failed",
  "liveView.lostLimit": "delivery limit; no DLQ edge",
  "liveView.lostSkipped":
    "{count, plural, one {skipped after {count} delivery; offset committed} other {skipped after {count} deliveries; offset committed}}",
  // The cache's own request to its origin for something it doesn't hold; not a client reading from the cache.
  "liveView.lostCacheFetch": "cache fetch",
  "liveView.lostRefreshOrigin": "cache refresh has no origin",
  "liveView.lostFetchOrigin": "cache fetch has no origin",
  "liveView.lostUnknown": "lost",
  "liveView.shedFull": "shed: queue full",
  "liveView.shedWaited": "shed: waited too long",
  // Admission turned it away: too many at once.
  "liveView.refusedConcurrency": "concurrency",
  // Why a gateway or an API refused a message, in lower case, in brackets after a line of the event log.
  "liveView.refusedRoute": "no route matches",
  "liveView.refusedTarget": "no eligible connection",
  "liveView.refusedEndpoint": "unknown endpoint",
  "liveView.refusedData": "invalid limit settings",
  "liveView.refusedSharedQuota": "conflicting shared quota",
  "liveView.refusedAllocation": "unknown shared allocation",
  // The API's limits count this unit, but nothing says how much of it one call uses.
  "liveView.refusedCost":
    "{unit, select, tokens {unknown token cost} inputTokens {unknown input token cost} outputTokens {unknown output token cost} costPoints {unknown cost in points} other {unknown byte cost}}",
  // Over a limit: {quota} is its name, then what it counts.
  "liveView.refusedQuota":
    "{unit, select, requests {{quota}: requests} tokens {{quota}: tokens} inputTokens {{quota}: input tokens} outputTokens {{quota}: output tokens} costPoints {{quota}: cost points} other {{quota}: bytes}}",
  "liveView.injectAt": "Inject at <strong>{name}</strong>",
  // Send the messages over this many seconds.
  "liveView.spreadOver": "Spread over (s)",
  "liveView.expectations": "Expectations",
  // "Show each" is what the button does: it opens the list.
  "liveView.expectationsHold":
    "{passed, plural, one {Expectations: {passed} of {total} holds. Show each} other {Expectations: {passed} of {total} hold. Show each}}",
  "liveView.expectationsFailed":
    "{passed, plural, one {Expectations: {passed} of {total} holds, some failed. Show each} other {Expectations: {passed} of {total} hold, some failed. Show each}}",
  // One expectation read aloud: "Everything arrives: holds, now 120".
  "liveView.expectationState":
    "{state, select, pass {{name}: holds, now {value}} fail {{name}: failed, now {value}} other {{name}: pending, now {value}}}",
  "liveView.expectationHolds": "holds · now <mono>{value}</mono>",
  "liveView.expectationFailed": "failed · now <mono>{value}</mono>",
  "liveView.expectationPending": "pending · now <mono>{value}</mono>",
  "liveView.inSystem": "Messages travelling, queued or being processed",
  // {scale} is {count} as shown ("2.5", "1.2k").
  "liveView.inSystemScale":
    "Messages travelling, queued or being processed (real messages; 1 dot ≈ {count, plural, one {{scale} message} other {{scale} messages}})",
  "liveView.downHint": "Down: messages fail or are dropped",
  "liveView.pausedHint": "Paused: messages wait here",
  "liveView.paused": "paused",
  // On a component that was added while the simulation ran, when the timeline is before that moment: 42.0 s, or 1:05.
  "liveView.joinsAt": "Joins at {time}",
  // The same component once the run has reached that moment.
  "liveView.joinedAt": "Joined at {time}",
  "liveView.blockedHint": "Blocked by a deny rule: on purpose, not lost",
  // Badges under a node: how many messages, in very little room. {shown} is {count} as shown, like "1.2k".
  "liveView.blockedCount": "{count, plural, one {<b>{shown}</b> blocked} other {<b>{shown}</b> blocked}}",
  "liveView.queuedCount": "{count, plural, one {<b>{shown}</b> queued} other {<b>{shown}</b> queued}}",
  // Badge at a broker: its messages whose delivery failed. They wait there, then the broker delivers them again.
  "liveView.retryCount":
    "{count, plural, one {<b>{shown}</b> waiting to retry} other {<b>{shown}</b> waiting to retry}}",
  // Tooltip of the badge "3 waiting to retry" at a broker. "They" are the messages it counts.
  "liveView.retryHint": "Their delivery failed. After a wait, they are delivered again.",
  "liveView.lagCount": "{count, plural, one {<b>{shown}</b> lag} other {<b>{shown}</b> lag}}",
  "liveView.unreadCount":
    "{count, plural, one {Nobody reads this yet · <b>{shown}</b> kept} other {Nobody reads this yet · <b>{shown}</b> kept}}",
  "liveView.failingOver": "failing over",
  // Replicas with nothing to do: "3/6 idle".
  "liveView.idleCount": "{idle, plural, one {<b>{idle}/{replicas}</b> idle} other {<b>{idle}/{replicas}</b> idle}}",
  // Heading of a note when the simulation has no title.
  "liveView.note": "Note",
  // Beside the Continue button.
  "liveView.orPressSpace": "or press <kbd>Space</kbd>",
  "liveView.slowLoadingHint": "Live is paused until slow motion is ready. Esc goes back to live.",
  "liveView.slowLoading": "Loading slow motion…",
  "liveView.slowCancel": "Esc to cancel",
  "liveView.slowHint":
    "Live is paused while slow motion replays one message. Esc goes back to live, where it left off.",
  "liveView.slowMotion": "Slow motion",
  "liveView.livePaused": "live paused",
  "liveView.journeyTime": "Journey time, in real (simulated) seconds",
  // {now} and {total} are times such as "1.20 s". "real": simulated time, not slow-motion time.
  "liveView.journeyClock": "{now} / {total} real",
  "liveView.slowTime": "Slow motion time",
  "liveView.slowTimeValue": "{now} of {total} real",
  "liveView.downstream": "Highlighting everything downstream of this edge",
  // Slow motion's captions over the diagram: short, what one message goes through.
  "liveView.beatJoined": "{name} · {type} (joined in flight)",
  "liveView.beatSends": "{name} · sent {type}",
  "liveView.beatWaited": "{name} · waited {time}",
  // At a queue, after a failed delivery. {time} is like "30.0 s".
  "liveView.beatRetryWait": "{name} · waits {time}, then it's delivered again",
  "liveView.beatRetried": "{name} · ↺ retried {count}× over {time}",
  "liveView.beatAttemptFailed": "attempt {count} failed",
  // What a node does with a message: saves it, forwards a request ("route POST /orders"), or just works on it.
  "liveView.beatWrite": "write {type}",
  "liveView.beatRoute": "route {name}",
  "liveView.beatProcessing": "processing",
  "liveView.beatParked": "parked in {name}",
  "liveView.beatKept": "kept in {name}: nobody reads it",
  "liveView.beatQueued": "queued in {name}",
  // A topic or stream adds the message at the end of its log.
  "liveView.beatAppended": "appended to {name}",
  "liveView.beatDeadLettered":
    "{count, plural, one {Dead-lettered after {count} attempt} other {Dead-lettered after {count} attempts}}",
  "liveView.beatDeadLetterKept":
    "{count, plural, one {Dead-lettered after {count} delivery · kept in the broker's dead-letter queue} other {Dead-lettered after {count} deliveries · kept in the broker's dead-letter queue}}",
  "liveView.beatDeadLetterKeptUnknown": "Dead-lettered after ? deliveries · kept in the broker's dead-letter queue",
  "liveView.beatDropped": "Dropped · {reason}",
  // How a journey ended.
  "liveView.endedDeadLettered": "Dead-lettered",
  "liveView.endedDropped": "Dropped",
  "liveView.endedKept": "Kept in {name}, unread",
  "liveView.endedWaiting": "Still waiting at {name}",
  "liveView.endedLag": "Still waiting at {name} · lag {count, number}",
  // {count} messages wait in the same partition, this one too.
  "liveView.endedPartition":
    "Still waiting at {name}, in {unit, select, shards {shard} other {partition}} {number, number} · {count, number} waiting there",
  "liveView.endedQueued":
    "{count, plural, one {Still waiting at {name} · {count, number} queued} other {Still waiting at {name} · {count, number} queued}}",
  "liveView.endedBehind":
    "{count, plural, one {Still waiting at {name} · {count, number} waiting} other {Still waiting at {name} · {count, number} waiting}}",
  "liveView.copies": "{count, plural, one {{count} copy} other {{count} copies}}",
  "liveView.writes": "{count, plural, one {{count} write} other {{count} writes}}",
  // The capacity heat map: how busy a node is, for screen readers.
  "liveView.heatLevel":
    "{level, select, ok {{name}: healthy, {text}} warn {{name}: busy, {text}} hot {{name}: near capacity, {text}} other {{name}: over capacity, {text}}}",
  // Labels under a node, in little room. {rate} is messages per second, like "4.1k/s".
  "capacityView.downWaiting": "Down · {rate} waiting in {brokers}",
  "capacityView.downFailing": "Down · {rate} failing",
  "capacityView.pausedWaiting": "Paused · {rate} waiting",
  "capacityView.unreadKept": "Nobody reads this yet · {rate} kept",
  "capacityView.noConsumer": "No consumer · {rate} waiting",
  "capacityView.noLimit": "{rate} · no limit",
  "capacityView.noCapacity": "No capacity · {rate} waiting",
  // "82% · 4.1k/s of 5k/s": how much of its capacity it uses.
  "capacityView.usage": "{percent} · {rate} of {capacity}",
  // Names of queues and topics.
  "capacityView.namesMore": "{count, plural, one {{name} and {count} more} other {{name} and {count} more}}",
  // A change to make: "Payments 2 → 5 replicas".
  "capacityView.replicas": "{to, plural, one {{name} {from} → {to} replica} other {{name} {from} → {to} replicas}}",
  // A network device's bigger size, by its product name: "Edge firewall → campus size (PA-3440)".
  "capacityView.size": "{name} → {size, select, branch {branch} campus {campus} other {data centre}} size ({model})",
  // A network device's throughput.
  "capacityView.gbps": "{name} {from} → {to} Gbps",
  "capacityView.partitions":
    "{to, plural, one {{name} {from} → {to} partition} other {{name} {from} → {to} partitions}}",
  // {first} and {second} are changes, like "Payments 2 → 5 replicas".
  "capacityView.fixMore":
    "{count, plural, one {{first}, {second} and {count} more} other {{first}, {second} and {count} more}}",
  "capacityView.outage": "{state, select, down {{name} is down} other {{name} is paused}}",
  "capacityView.outages":
    "{count, plural, one {{state, select, down {{name} and {count} more are down} paused {{name} and {count} more are paused} other {{name} and {count} more are down or paused}}} other {{state, select, down {{name} and {count} more are down} paused {{name} and {count} more are paused} other {{name} and {count} more are down or paused}}}}",
  // A consumer is down, so its messages stay in the queue or topic they came from.
  "capacityView.waitBack": "Messages wait in {brokers} until it's back.",
  // {messages} is a count so far, like "49" or "1.2k".
  "capacityView.waitBackCount": "Messages wait in {brokers} until it's back ({messages} so far).",
  "capacityView.waitAllBack": "Messages wait in {brokers} until they're back.",
  "capacityView.failBack": "Messages sent to it fail until it's back.",
  "capacityView.failAllBack": "Messages sent to them fail until they're back.",
  "capacityView.pausedQueue": "Messages wait in its queue until it resumes.",
  "capacityView.pausedQueues": "Messages wait in their queues until they resume.",
  "capacityView.mixedWait": "Messages to them wait until they're back.",
  "capacityView.mixedFail": "Messages to them fail or wait until they're back.",
  // {text} is a usage label like "120% · 6k/s of 5k/s".
  "capacityView.alsoOver": "{name} is over capacity too: {text}.",
  "capacityView.alsoNear": "{name} is near capacity too: {text}.",
  "capacityView.noTraffic": "No traffic to analyse",
  "capacityView.noTrafficDetail": "Set a rate on an entry point to see where it backs up.",
  "capacityView.nobodyReads": "Nobody reads {name}",
  "capacityView.keepsUnread":
    "It keeps what's published, but nothing consumes it. Partitions can't change that: add a consumer.",
  "capacityView.waitsUnread": "Messages wait in it until a consumer takes them.",
  "capacityView.stuck": "{name} can't keep up at all",
  "capacityView.stuckDetail": "Its consumers can't take any of its messages.",
  "capacityView.idle":
    "{total, plural, one {{name}: {idle} of {total} replica idle} other {{name}: {idle} of {total} replicas idle}}",
  "capacityView.idleDetail": "A consumer group can't use more consumers than partitions. {text}",
  "capacityView.over": "{name} is over capacity",
  // A database over its own limit of queries at once.
  "capacityView.databaseHelp": "Shorter queries, or a higher limit, let it take more.",
  "capacityView.near": "{name} is near capacity",
  "capacityView.overMore":
    "{count, plural, one {{name} and {count} more are over capacity} other {{name} and {count} more are over capacity}}",
  "capacityView.nearMore":
    "{count, plural, one {{name} and {count} more are near capacity} other {{name} and {count} more are near capacity}}",
  "capacityView.busy": "{name} is busy",
  "capacityView.busyDetail": "{text}. Still some headroom.",
  "capacityView.mayLag": "{name} may not keep up",
  // A service reads for several consumer groups. Lag: messages that wait to be read.
  "capacityView.sharedThreads": "Consumer groups share the service's threads, so one may fall behind before it's full.",
  // Messages with the same key all go to one partition, which one reader reads. Rates like "18/s".
  // The Hot key check says these three too.
  "planning.hotRead": "From the busiest partition of {topic} its reader gets {gets}. A free reader can take {takes}.",
  "planning.keyFull": "More partitions or replicas won't be enough: spread the key, or make the reader faster.",
  "planning.hotKeyHelp":
    "Spreading the key, a faster reader, or more partitions with readers for them can help. Often it takes more than one: try it in the simulation.",
  "capacityView.hotKeyHelpShared":
    "Spreading the key, a faster reader, more partitions with readers for them, more replicas, or a service for each group can help. Often it takes more than one: try it in the simulation.",
  "capacityView.healthy": "Healthy: every service has headroom",
  "capacityView.busiest": "Busiest: {name} at {text}",
  // Messages go round in a circle, so the numbers never settled.
  "capacityView.unsettled": "A feedback loop didn't settle, so these are estimates.",
  "capacityView.partitionsUnread": "Nobody reads it yet, so more partitions change nothing.",
  // Partitions beyond the number of replicas in the group don't help.
  "capacityView.partitionsHotKey": "The hot key's messages all stay in one partition, however many there are.",
  "capacityView.partitionsGroup":
    "{count, plural, one {Its consumer group has {count} replica: partitions past {count} add no speed.} other {Its consumer group has {count} replicas: partitions past {count} add no speed.}}",
  "capacityView.partitionsLargest":
    "{count, plural, one {Its largest consumer group has {count} replica: partitions past {count} add no speed.} other {Its largest consumer group has {count} replicas: partitions past {count} add no speed.}}",
  "capacityView.fix": "Fix: {fix}",
  "capacityView.addConsumerHint": "Add a service that reads it (undo with Ctrl+Z)",
  "capacityView.applyHint": "Apply the fix (undo with Ctrl+Z)",
  "capacityView.apply": "Apply fix",
  // Saving the capacity panel's values failed. {problem} is a sentence from the file check, in English.
  "capacityView.cannotSave": "Cannot save: {problem}",
  "capacityView.saveLimits":
    "Reduce the inputs: entry rates must be at most {rate, number} msg/s, and total scripted traffic at most {dots, number} dots (messages × the Traffic multiplier ÷ messages per dot).",
  "capacityView.saveSize":
    "Cannot save: the diagram exceeds the storage size limit. Reduce the diagram or simulation size.",
  // Beside the heading "Inputs & capacity" (how much traffic enters, and how big each service is): some changes there
  // aren't saved yet.
  "capacityPanel.unsaved": "unsaved",
  "capacityPanel.estimated": "Estimated utilisation",
  // Two percentages side by side: before the change and now.
  "capacityPanel.before": "Before <strong>{value}</strong>",
  "capacityPanel.now": "Now <strong>{value}</strong>",
  "capacityPanel.unavailable": "Unavailable",
  // {title} is a simulation's name.
  "capacityPanel.forSimulation": "For <b>{title}</b>. Changes apply now; save to keep them.",
  "capacityPanel.forFreePlay": "Free play: rates and sizes from the diagram. Changes apply now; save to keep them.",
  "capacityPanel.whatIf": "What if",
  "capacityPanel.compareHint": "Compare {name} as you change inputs",
  "capacityPanel.noEstimate": "No settled estimate to compare yet",
  "capacityPanel.clearComparison": "Clear comparison",
  // Keep the busiest service's estimate in view, to compare it.
  "capacityPanel.pinBusiest": "Pin busiest",
  "capacityPanel.traffic": "Traffic",
  "capacityPanel.trafficHint": "Every entry rate at once",
  "capacityPanel.capacity": "Capacity",
  "capacityPanel.capacityHint": "Every service's replicas at once",
  "capacityPanel.presets": "Presets",
  "capacityPanel.normal": "Normal",
  "capacityPanel.normalHint": "1× traffic, 1× capacity, saved partitions",
  // A shopping day with very high traffic; use the name your readers know it by.
  "capacityPanel.blackFriday": "Black Friday",
  "capacityPanel.blackFridayHint": "5× traffic",
  "capacityPanel.halfPods": "Half the pods",
  "capacityPanel.halfPodsHint": "Capacity × 0.5",
  "capacityPanel.doublePartitions": "Double partitions",
  "capacityPanel.doublePartitionsHint": "Every topic and stream gets 2× partitions",
  "capacityPanel.entryPoints": "Entry points",
  "capacityPanel.entryPointsHint": "How many messages enter here per second",
  "capacityPanel.services": "Services",
  "capacityPanel.servicesHint": "Replicas are pods; latency is the time to handle one message",
  "capacityPanel.brokers": "Topics & queues",
  "capacityPanel.showBusiest": "Show the busiest only",
  "capacityPanel.showAll": "{count, plural, one {Show all ({count} more)} other {Show all ({count} more)}}",
  "capacityPanel.footnote":
    "Planning estimate at peak rates. Gateways and databases aren't capacity-limited in this simulation.",
  "capacityPanel.resetHint": "Back to the saved values",
  "capacityPanel.reset": "Reset",
  "capacityPanel.saveSimulation": "Save to simulation",
  "capacityPanel.saveDiagram": "Save to diagram",
  "capacityPanel.whereEnters": "Where does traffic enter?",
  "capacityPanel.addEntry":
    "Nothing sends messages into this diagram yet. Add an entry point, then set its rate in msg/s.",
  "capacityPanel.addSender":
    "Nothing sends messages into this diagram yet. Add a client, partner or scheduler in front of where messages enter.",
  // A button that adds a sender in front of the node {name}.
  "capacityPanel.trafficInto": "Traffic into {name}",
  "capacityPanel.rateRange": "Use 0–{max, number} msg/s.",
  "capacityPanel.rateOf": "{name} rate",
  // {rate} is like "4.1k/s".
  "capacityPanel.rateValue": "{rate} (messages per second)",
  "capacityPanel.rateLabel": "{name}: messages per second",
  // Messages per second.
  "capacityPanel.rateUnit": "msg/s",
  // Labels on a service or topic: nothing limits it, it has no traffic, nothing reads it.
  "capacityPanel.noLimit": "no limit",
  "capacityPanel.idle": "idle",
  "capacityPanel.noReader": "no reader",
  "capacityPanel.useWhole": "Use a whole number from {min} to {max}.",
  "capacityPanel.useWholeAny": "Use a whole number from {min} to a finite value.",
  "capacityPanel.useNumber": "Use from {min} to {max}.",
  "capacityPanel.useNumberAny": "Use from {min} to a finite value.",
  // Buttons that lower and raise a number, by the node's name. A broker calls its partitions shards (Kinesis),
  // subscriptions (Service Bus) or bindings (RabbitMQ).
  "capacityPanel.fewerReplicas": "Fewer {name} replicas",
  "capacityPanel.moreReplicas": "More {name} replicas",
  "capacityPanel.fewerPartitions":
    "{kind, select, shards {Fewer {name} shards} subscriptions {Fewer {name} subscriptions} bindings {Fewer {name} bindings} other {Fewer {name} partitions}}",
  "capacityPanel.morePartitions":
    "{kind, select, shards {More {name} shards} subscriptions {More {name} subscriptions} bindings {More {name} bindings} other {More {name} partitions}}",
  // A field's name for screen readers: a node's name and what the field sets.
  "capacityPanel.replicasOf": "{name} Replicas",
  "capacityPanel.partitionsOf":
    "{kind, select, shards {{name} Shards} subscriptions {{name} Subscriptions} bindings {{name} Bindings} other {{name} Partitions}}",
  "capacityPanel.latencyOf": "{name} Latency",
  "capacityPanel.failuresOf": "{name} Failures",
  "capacityPanel.parallelOf": "{name} Parallel",
  "capacityPanel.jitterOf": "{name} Jitter",
  "capacityPanel.onFailureOf": "{name} On failure",
  "capacityPanel.failures": "Failures",
  // {capacity} is a multiplier: "4 replicas with Capacity × 0.5". The word is the label of a control on this panel.
  "capacityPanel.replicasWith":
    "{count, plural, one {{count} replica with Capacity × {capacity}.} other {{count} replicas with Capacity × {capacity}.}}",
  "capacityPanel.advancedHint": "parallel work, jitter, retries",
  // How many messages one replica handles at the same time; "each" is the unit after the number.
  "capacityPanel.parallel": "Parallel",
  "capacityPanel.each": "each",
  // Random variation of the latency.
  "capacityPanel.jitter": "Jitter",
  // What happens to a message that failed: back to the queue, or tried again right here.
  "capacityPanel.onFailure": "On failure",
  "capacityPanel.requeue": "Requeue",
  "capacityPanel.retryInPlace": "Retry in place",
  "capacityPanel.competing": "Competing consumers: every replica can work.",
  // How many real messages one dot on the canvas stands for.
  "capacityPanel.dot":
    "{count, plural, one {1 dot ≈ <b>{messages}</b> message} other {1 dot ≈ <b>{messages}</b> messages}}",
  "capacityPanel.dotSampled": "Dots are sampled; counters count every message.",
  "capacityPanel.dotHint": "How many real messages each dot stands for",
  "capacityPanel.perDot": "Messages per dot",
  // {scale} is messages per dot, like "10" or "1.2k".
  "capacityPanel.dotAuto": "Auto ({scale})",
  "capacityPanel.dotIsAuto": "{scale} (auto)",
  "capacityPanel.dotSaved": "{scale} (saved)",
  // "Check traffic limits": raises the traffic step by step until something is overloaded.
  "capacityPanel.check": "Check traffic limits",
  "capacityPanel.checkCancel": "Cancel check",
  "capacityPanel.checkClear": "Clear result",
  "capacityPanel.checkBudget": "This plan needs more work than the interactive check allows.",
  "capacityPanel.checkUnsettled": "The workload estimate did not settle.",
  "capacityPanel.checkNoDemand": "Add incoming traffic to check limits.",
  "capacityPanel.checkNoLimit": "No overload found. No finite service capacity to compare.",
  // Short reasons after a node's name.
  "capacityPanel.checkUnknown": "Unknown capacity",
  "capacityPanel.checkOutage": "Down or paused",
  "capacityPanel.checkNoConsumer": "No consumer",
  "capacityPanel.checkZero": "No capacity",
  "capacityPanel.checkAdmission": "The limit lets nothing through",
  "capacityPanel.checkRouting": "Requests rejected by routing",
  "capacityPanel.checkShared": "May not keep up: consumer groups share its threads",
  // {traffic} and {start} are multipliers of today's traffic, like "5×".
  "capacityPanel.checkFine": "No modelled overload at {traffic}",
  "capacityPanel.checkFineRange": "No modelled overload at tested settings from {start} to {traffic}",
  "capacityPanel.checkUnable": "Unable to serve traffic at {traffic}",
  "capacityPanel.checkInconclusive": "Inconclusive at {traffic}",
  "capacityPanel.checkAlready": "Already over a limit at {traffic}",
  "capacityPanel.checkFirst": "First overload found at {traffic}",
  "capacityPanel.checkExceeds": "<bdi>{name}</bdi> · Over capacity",
  // The node {name} turns some requests away. {route} is their address, like "POST /orders", or
  // capacityPanel.checkUnaddressed.
  "capacityPanel.checkThrottles": "<bdi>{name}</bdi> · Throttled: <bdi>{route}</bdi>",
  "capacityPanel.checkUnaddressed": "unaddressed traffic",
  "capacityPanel.checkPartial": "Some limits could not be assessed.",
  // Opens the rest of the list.
  "capacityPanel.checkMore": "{count, plural, one {{count} more} other {{count} more}}",
  "capacityPanel.checkBasis":
    "Uses peak rates and current replicas. Tests the current setting and higher slider stops. Excludes future events, bursts and scaling changes.",
  // Beside "Check traffic limits": plays the simulation with more and more traffic, to see when it stops working.
  "capacityPanel.try": "Try it in the simulation",
  "capacityPanel.tryStop": "Stop trying",
  "capacityPanel.tryStopHint": "Keeps what was found so far (Esc)",
  "capacityPanel.tryAgain": "Try again",
  "capacityPanel.tryHint": "The check calculates. Trying plays rising traffic and measures.",
  "capacityPanel.growth": "Project traffic growth",
  "capacityPanel.growthMonthly": "Monthly growth",
  "capacityPanel.growthInvalid": "Enter at least 0.01%.",
  "capacityPanel.growthResult":
    "{count, plural, one {Traffic grows from {start} to at least {target} in {count} month.} other {Traffic grows from {start} to at least {target} in {count} months.}}",
  "capacityPanel.growthNone": "This result can't be projected.",
  "capacityPanel.growthChecking": "Checking traffic limits…",
  "capacityPanel.growthAgain": "Check traffic limits again to update the projection.",
  "capacityPanel.growthBasis":
    "Assumes a fixed monthly growth rate and traffic mix. Overload may occur between tested settings.",
  // "Try it in the simulation": what was measured. {traffic}, {holds} and {fails} are multipliers of the diagram's
  // traffic, like "4×". "Holds" means that it kept working: nothing much was lost and no work piled up.
  "tryTraffic.running": "Playing rising traffic…",
  "tryTraffic.now": "Now at {traffic}.",
  // The same traffic once more, with other random numbers.
  "tryTraffic.nowAgain": "Now at {traffic} again, with other luck.",
  "tryTraffic.stopped": "Stopped before anything was measured.",
  "tryTraffic.edited": "Stopped: the diagram or its inputs changed.",
  "tryTraffic.stale": "This result is from before your last change.",
  "tryTraffic.holdsNot": "Measured: holds at {holds}, not at {fails}",
  "tryTraffic.holdsAll": "Measured: holds at all traffic played, up to {holds}",
  // Some of the lower settings didn't, or can't be told.
  "tryTraffic.holds": "Measured: holds at {holds}",
  "tryTraffic.holdsSoFar": "Measured: holds at {holds}. Above that isn't certain.",
  "tryTraffic.fails": "Measured: doesn't hold at {fails}",
  "tryTraffic.failsAll": "Measured: doesn't hold at any traffic played, from {lowest} to {highest}",
  "tryTraffic.unclear": "Couldn't tell at what traffic it holds",
  // The search ended before everything was played twice.
  "tryTraffic.soFar.holdsNot": "So far: held at {holds}, not at {fails}",
  "tryTraffic.soFar.holds": "So far: held at {holds}",
  "tryTraffic.soFar.fails": "So far: didn't hold at {fails}",
  // Why a traffic level says nothing. {name} is a component, {label} one of the diagram's own expectations.
  "tryTraffic.unsure.tooBig": "{traffic} is too big to play here.",
  "tryTraffic.unsure.few": "At {traffic}, too few messages from {name} were played to be sure.",
  "tryTraffic.unsure.coarse":
    "At {traffic}, {name}'s rate limit takes only a few messages at once, and each dot stands for several: too coarse to tell.",
  "tryTraffic.unsure.none": "At {traffic}, not one message was sent.",
  "tryTraffic.unsure.pending": "“{label}” can't be judged: what it's about isn't in the diagram.",
  "tryTraffic.unsure.unmeasured":
    "At {traffic}, “{label}” couldn't be judged: there was nothing to measure yet when it was due.",
  "tryTraffic.unsure.close":
    "At {traffic}, “{label}” is too close to its limit to tell: with this much traffic, each dot stands for several messages.",
  "tryTraffic.unsure.lostFew":
    "At {traffic}, {name} lost {count, number} of {total, number} messages: too few to tell whether there was too much traffic.",
  "tryTraffic.unsure.lost":
    "At {traffic}, {name} lost {count, number} of {total, number} messages. That doesn't prove that there was too much traffic.",
  "tryTraffic.unsure.anyway":
    "At {traffic}, {name} lost {count, number} of {total, number} messages. Some are lost even when they're sent one at a time, so that may not be the traffic's doing.",
  // The same two for a topic, which delivers each message to several groups of readers.
  "tryTraffic.unsure.gaveUp":
    "At {traffic}, {name} gave up on {count, plural, one {# delivery} other {# deliveries}} to its readers. That doesn't prove that there was too much traffic.",
  "tryTraffic.unsure.gaveUpAnyway":
    "At {traffic}, {name} gave up on {count, plural, one {# delivery} other {# deliveries}} to its readers. It gives some up even when messages are sent one at a time, so that may not be the traffic's doing.",
  // The same two where only attempts can be counted: what failed may have been tried again, and worked.
  "tryTraffic.unsure.attempts":
    "At {traffic}, some attempts failed at {name}. Whether messages were lost in the end can't be told from that.",
  "tryTraffic.unsure.attemptsAnyway":
    "At {traffic}, some attempts failed at {name}. Some do even when messages are sent one at a time. Whether any were lost in the end can't be told from that.",
  "tryTraffic.unsure.lucky":
    "At {traffic}, nothing was lost. But some attempts fail at {name} even when messages are sent one at a time, and too few were sent to show that.",
  // A fallback is the answer that a caller gives when its own call failed.
  "tryTraffic.unsure.fallback":
    "At {traffic}, nothing was lost, but {name} answered some requests with a fallback. Add an expectation that says whether that's good enough.",
  "tryTraffic.unsure.rising":
    "At {traffic}, work had begun to pile up, but not enough to be sure. A longer run might tell.",
  "tryTraffic.unsure.outage":
    "This simulation takes something down or changes it, so what goes wrong may not be the traffic's doing. Add an expectation that says what should still work, and it can be tried.",
  "tryTraffic.unsure.scaling":
    "At {traffic}, something gave way while replicas were still being added: a longer run might hold.",
  // After one of the reasons above. What went wrong follows.
  "tryTraffic.seen": "Something did go wrong in what was played:",
  // One of the diagram's own expectations, in its author's words.
  "tryTraffic.missed": "Expectation not met: {label}",
  // {name} is a component. Another sentence follows that says how it gave way.
  "tryTraffic.first": "First to give way: {name}, {seconds} s into the run.",
  // It was still working on what it had got.
  "tryTraffic.firstAfter": "First to give way: {name}, {seconds} s after the traffic ended.",
  "tryTraffic.firstAtOnce": "First to give way: {name}, from the start of the run.",
  // {names} are two components or more, and nobody can tell which one was first.
  "tryTraffic.firstTogether": "First to give way, at the same moment: {names}, {seconds} s into the run.",
  "tryTraffic.firstTogetherAfter":
    "First to give way, at the same moment: {names}, {seconds} s after the traffic ended.",
  // One of them, and a sentence like "It turned away 5% of what reached it."
  "tryTraffic.each": "{name}: {how}",
  "tryTraffic.waiting": "What waited there kept growing, to {count, number} by the time the traffic ended.",
  "tryTraffic.refused": "It turned away {percent} of what reached it.",
  "tryTraffic.lost": "It gave up on {percent} of its work, because answers came too late.",
  "tryTraffic.lostFor":
    "It gave up on {percent} of its work, because answers came too late. It mostly waited for {names}.",
  "tryTraffic.failed": "It gave up on {percent} of its work, because its calls to {names} failed.",
  "tryTraffic.dead": "{percent} of its messages ran out of deliveries.",
  // A topic, which delivers each message to several groups of readers.
  "tryTraffic.deadCount": "It gave up on {count, number} deliveries to its readers.",
  // After tryTraffic.waiting. {names} take work from a queue.
  "tryTraffic.readers": "Not keeping up: {names}.",
  "tryTraffic.waitsFor": "It mostly waited for {names}.",
  // After tryTraffic.missed, when no component lost work or kept falling behind. {name} is a component.
  "tryTraffic.noSignAt": "That's measured at {name}. No component stood out as the first to give way.",
  "tryTraffic.noSign": "No component stood out as the first to give way.",
  "tryTraffic.otherRun": "In the other run it was {name} first.",
  // The expectations are met at {traffic}, but {name} gave way. {how} is a sentence, like "It turned away 5% of what reached it."
  "tryTraffic.allTheSame": "At {traffic} the expectations are met, but {name} gave way all the same. {how}",
  "tryTraffic.between": "Nothing between {holds} and {fails} was played.",
  "tryTraffic.lower":
    "At some lower settings it didn't hold, or that couldn't be told: How it was measured lists them.",
  "tryTraffic.mixed": "At {levels}, one run held and one didn't.",
  "tryTraffic.early.time": "Time ran out before this was certain.",
  "tryTraffic.early.stop": "You stopped it before this was certain.",
  "tryTraffic.early.failed": "It broke off before this was certain.",
  "tryTraffic.once": "Not every setting here was checked with a second run.",
  // The simulation advances in steps of 10 ms, so what takes {name} 4 ms is played as 10 ms.
  "tryTraffic.brief":
    "Work at {name} is shorter than 50 ms, and the simulation rounds it up to steps of 10 ms: really it may hold more.",
  "tryTraffic.lasted": "Each run lasted {seconds} s; something that piles up slowly can need longer.",
  "tryTraffic.lastedRange": "The runs lasted from {from} to {to} s; something that piles up slowly can need longer.",
  "tryTraffic.calculated":
    "The calculation puts the first overload at {traffic}: it compares peak rates with capacity, and leaves out queues, timeouts and retries.",
  "tryTraffic.calculatedNone":
    "The calculation finds no overload: it compares peak rates with capacity, and leaves out queues, timeouts and retries.",
  "tryTraffic.play": "Play {traffic}",
  "tryTraffic.playHint": "Plays this run in Live. Nothing is added to the diagram.",
  "tryTraffic.playStale": "Something changed since: try again first",
  "tryTraffic.playTooMuch":
    "Live can't open this run: with the diagram's saved simulations, it's more traffic than one file may have.",
  // The title of the unsaved simulation that Play opens.
  "tryTraffic.simulation": "{simulation} at {traffic}",
  "tryTraffic.simulationOwn": "Traffic at {traffic}",
  // A component, and the boundary around it.
  "tryTraffic.inBoundary": "{name}, in {boundary}",
  "tryTraffic.about": "How it was measured",
  // Names the list of traffic levels below.
  "tryTraffic.levels": "Traffic played",
  "tryTraffic.level.held": "{traffic}: held",
  "tryTraffic.level.heldTwice": "{traffic}: held twice",
  "tryTraffic.level.failed": "{traffic}: didn't hold",
  "tryTraffic.level.failedTwice": "{traffic}: didn't hold, twice",
  "tryTraffic.level.mixed": "{traffic}: held once, and once not",
  "tryTraffic.level.unclear": "{traffic}: couldn't tell",
  "tryTraffic.about.own": "Played with the diagram's own rates. All sources rise together.",
  "tryTraffic.about.saved": "Played “{simulation}” whole, with its stages. All sources rise together.",
  // {traffic} is the setting in use, like 1×.
  "tryTraffic.about.busiest":
    "{count, plural, one {At {traffic}, # message was sent in the busiest second.} other {At {traffic}, # messages were sent in the busiest second.}}",
  "tryTraffic.about.warm":
    "The first {seconds} s of each run, while traffic climbs and settles, don't count against it.",
  "tryTraffic.about.warmScaling":
    "The first {seconds} s of each run, while traffic climbs and replicas are added, don't count against it.",
  "tryTraffic.about.losses":
    "It holds if every message finishes, and no more is under way at the end than halfway. It doesn't if a component loses over 1% because of the traffic, or if work keeps piling up.",
  "tryTraffic.about.expectations":
    "{count, plural, one {It holds if the saved expectation is met.} other {It holds if the # saved expectations are met.}}",
  // {labels} are expectations like “Exactly 300 orders arrive”.
  "tryTraffic.about.exact": "Left out, because they are about an exact amount of traffic: {labels}.",
  "tryTraffic.about.luck": "Each setting that the answer rests on was played again with other luck.",
  "tryTraffic.about.between": "Traffic between these settings, or beyond them, can do differently.",
  "tryTraffic.about.dots":
    "{count, plural, one {A dot stood for up to # message, so a smaller loss can't show.} other {A dot stood for up to # messages, so a smaller loss can't show.}}",
  "tryTraffic.about.fresh": "Every run starts fresh: what you took down in Live is up.",
  "tryTraffic.none.traffic": "Nothing sends traffic, so there's nothing to raise. Add traffic first.",
  "tryTraffic.none.time": "Time ran out before anything was measured: this diagram is too big to try here.",
  "tryTraffic.none.failed": "Couldn't play the traffic.",
  "tryTraffic.none.unsupported": "This browser can't play it in the background.",
  // The card that follows one message through the diagram.
  "traceCard.name": "Message trace",
  "traceCard.nameOf": "Message trace: {type} #{id}",
  "traceCard.waitDeadLetter": "Waiting for a message to dead-letter…",
  "traceCard.waitAt": "Waiting for the next message at {name}…",
  "traceCard.waitFor": "Waiting for message #{id}…",
  "traceCard.waitNext": "Waiting for the next message…",
  "traceCard.sendOne": "Send one now",
  "traceCard.escEnds": "Esc ends the trace",
  // How the journey ended: a deny rule stopped it, it waits in a queue, or a topic keeps it.
  "traceCard.blocked": "Blocked",
  "traceCard.blockedHint": "A deny rule stopped it: on purpose, not lost",
  "traceCard.waiting": "Waiting",
  "traceCard.kept": "Kept",
  "traceCard.waitingHint": "Nobody reads {name}: the message waits there for a consumer",
  "traceCard.keptHint": "Nobody reads {name}: it keeps the message",
  // {name} is the node the message came from.
  "traceCard.from": "from {name}",
  // Small words under the journey's total time.
  "traceCard.endToEnd": "end to end",
  "traceCard.soFar": "so far",
  // One hop is one move between two nodes.
  "traceCard.hops": "{count, plural, one {{count} hop} other {{count} hops}}",
  "traceCard.retries": "{count, plural, one {{count} retry} other {{count} retries}}",
  // More copies of the message.
  "traceCard.moreCopies": "{count, plural, one {+{count} more} other {+{count} more}}",
  "traceCard.moreCopiesHint": "Slow motion shows four copies leaving together; the list has them all",
  "traceCard.hopList": "Hops",
  "traceCard.joined": "Joined in flight: earlier hops weren't recorded.",
  "traceCard.cutShort": "Cut short: a very long journey.",
  "traceCard.slowHint": "Watch this message node by node, in slow motion",
  "traceCard.slowKeys": "← → step hop by hop · Space pauses",
  "traceCard.escReturns": "Esc returns",
  "traceCard.travelling": "Still travelling · Esc ends",
  "traceCard.backToLive": "Back to live (Esc)",
  "traceCard.end": "End trace (Esc)",
  // The lines under a node's name in the trace, in lower case: what happened to the message there.
  "traceCard.sent": "sent {type}",
  "traceCard.attemptsFailed": "attempts {first}–{last} failed",
  "traceCard.deadLettered":
    "{count, plural, one {dead-lettered after {count} delivery} other {dead-lettered after {count} deliveries}}",
  "traceCard.deadLetteredUnknown": "dead-lettered after ? deliveries",
  "traceCard.dropped": "dropped: {reason}",
  "traceCard.denied": "blocked by a deny rule",
  "traceCard.redelivered": "redelivered, attempt {count}",
  // After a failed attempt: how long the message waits at its queue. {time} is like "30.0 s".
  "traceCard.retryWait": "waits {time} at {name}",
  "traceCard.deadLetterFrom": "dead letter from {name}",
  // The message changed its type on the way: "from Orders · as OrderPaid".
  "traceCard.renamed": "as {type}",
  // Tooltip of a hop: where its time went, "From Orders: waited 0.20 s, processed 0.05 s". {parts} is a list of the
  // three below that apply.
  "traceCard.breakdown": "From {name}: {parts}",
  "traceCard.waited": "waited {time}",
  "traceCard.processed": "processed {time}",
  "traceCard.travelled": "travelled {time}",
  // Said by screen readers before a row of the list: "Play from here: +0.4 s Order service from Storefront".
  "traceCard.playFrom": "Play from here:",
  // Under the title of a traced message's sequence diagram, after its summary: tracing began while the message was on its
  // way; its journey was too long to record whole.
  "traceCard.seqPartial": "joined in flight",
  "traceCard.seqTruncated": "cut short (very long journey)",
  "traceCard.seqAlt": "Sequence diagram: {title}, {summary}",
  "traceCard.seqReply": "reply",
  "traceCard.seqBack": "back to the broker after attempt {count}",
  "traceCard.seqBackWait": "back to the broker after attempt {count}, waits {time}",
  "traceCard.seqDeadLetter": "{type} (dead letter)",
  "traceCard.seqAttempt": "✕ attempt {count} failed",
  "traceCard.seqAttempts": "✕ attempts {first}–{last} failed",
  "traceCard.seqDeadLettered":
    "{count, plural, one {Dead-lettered after {count} delivery} other {Dead-lettered after {count} deliveries}}",
  "traceCard.seqDeadLetteredUnknown": "Dead-lettered after ? deliveries",
  "traceCard.seqDropped": "Dropped: {reason}",
  // The line under the title: "2.41 s end to end · 3 copies · 2 retries · dead-lettered".
  "traceCard.seqTotal": "{time} end to end",
  "traceCard.seqTotalSoFar": "{time} end to end so far",
  "traceCard.seqWasDeadLettered": "dead-lettered",
  "traceCard.seqWasDropped": "{count, plural, one {{count} dropped} other {{count} dropped}}",
  "traceCard.seqWasBlocked":
    "{count, plural, one {{count} blocked by a deny rule} other {{count} blocked by a deny rule}}",
  // Where the time went between two steps. {time} and {waited} are like "0.45 s".
  "traceCard.gapLater": "{time} later",
  "traceCard.gapRetrying": "{time} at {name}: failing and retrying",
  "traceCard.gapAt": "{time} at {name}",
  "traceCard.gapWaited": "{time} at {name}: waited {waited} for a worker",
  "traceCard.gapProcessing": "{time} at {name}: processing",
  "traceCard.gapRetryWait": "{time} at {name}: waiting to be delivered again",
  "traceCard.gapWaiting": "{time} waiting in {name}",
  // One arrow of the sequence diagram read aloud. {time} is like "+0.45 s".
  "traceCard.seqArrow":
    "{style, select, sync {{from} → {to}: {label} (sync), arrives {time}} async {{from} → {to}: {label} (async), arrives {time}} reply {{from} → {to}: {label} (reply), arrives {time}} retry {{from} → {to}: {label} (retry), arrives {time}} other {{from} → {to}: {label} (dlq), arrives {time}}}",
  // Recording a video of the live view.
  "recorder.title": "Record video",
  "recorder.subtitle": "A video of this live view, to drop into Slack or a deck.",
  "recorder.failed": "Recording failed. Start again and keep this tab open.",
  "recorder.lost": "Recording failed: the browser lost the capture. Start again and keep this tab open.",
  "recorder.notSaved": "Recording failed: the video could not be saved. Start again and keep this tab open.",
  "recorder.downloaded": "Downloaded {file}.",
  "recorder.discarded": "Discarded the recording.",
  // What was shared: this tab, a window or the screen.
  "recorder.scopeTitle": "Record the shared surface?",
  "recorder.scopeRecord": "Record shared surface",
  "recorder.scopeText":
    "The browser couldn't crop to the diagram. The video will include everything you shared, including content outside the diagram. Cancel to choose a different surface, or continue with this one.",
  "recorder.countdown": "Recording starts… <kbd>Esc</kbd> cancels",
  "recorder.waiting": "Waiting for the browser…",
  "recorder.start": "Start recording",
  "recorder.slow": "Record this slow motion",
  "recorder.slowHint": "It plays from the start and the recording stops at its end.",
  "recorder.fromStart": "Play “{title}” from the start and stop when it ends",
  "recorder.fromStartHint":
    "{count, plural, one {Notes that pause the story stay for {count} second, then it continues.} other {Notes that pause the story stay for {count} seconds, then it continues.}}",
  // "Allow" is the button in the browser's own question.
  "recorder.ask": "Your browser will ask to share this tab: choose it and Allow.",
  "recorder.exact": "Only the diagram is recorded, without sound.",
  "recorder.exactPresenting":
    "Only the diagram is recorded, in presentation view (no editing controls, larger text), without sound.",
  "recorder.shared": "The shared surface is recorded as it looks, without sound.",
  "recorder.sharedPresenting": "The shared surface is recorded as it looks, in presentation view, without sound.",
  "recorder.cropFails": "If cropping fails, you can cancel before recording.",
  "recorder.stopWith":
    "Stop with <kbd>Esc</kbd> or the Stop button. The video stays on this device until you download it.",
  "recorder.savingLabel": "Saving the recording",
  "recorder.recording": "Recording",
  "recorder.saving": "Saving…",
  "recorder.stopHint": "Stop (Esc)",
  "recorder.stop": "Stop",
  "recorder.yours": "Your recording",
  "recorder.discard": "Discard",
  "recorder.download": "Download",
  "recorder.uncropped":
    "This browser can't crop to the diagram, so the video shows everything you shared. Trim it in any video editor if you need to.",
  // A tab is a browser tab.
  "recorder.noCapture":
    "This browser can't record a tab. Use a desktop version of Chrome, Microsoft Edge or Firefox, or your system's screen recorder.",
  "recorder.noFormat":
    "This browser can't save video recordings. Use a recent Chrome, Microsoft Edge, Firefox or Safari, or your system's screen recorder.",
  "recorder.notAllowed":
    "Recording didn't start: sharing this tab wasn't allowed. Start again and choose Allow (or this tab) when the browser asks.",
  "recorder.busy":
    "Recording didn't start: the browser couldn't capture this tab. Close other screen recordings and try again.",
  "recorder.notStarted": "Recording didn't start. Try again, or use your system's screen recorder.",

  // The canvas's own hints. {combo} is a keyboard shortcut, {stencil} an id.
  "node.noteHint": "Double-click to write",
  "node.unknownStencil": 'Unknown stencil "{stencil}"',
  "node.growHint": "Add the next node ({combo}). Drag to connect",
  // The name of the box where the text of a note, a zone, a shape or a text on the canvas is typed.
  "node.annotationText": "{kind, select, text {Text} note {Note text} zone {Zone text} other {Shape text}}",
  "edge.dragStart": "Drag to start this edge from another node",
  "edge.dragEnd": "Drag onto another node",
  // On a connection's label: the configuration settings read over it. "2 secret": {secret} of them are secret, an adjective.
  "edge.settings": "{count, plural, one {{count} setting} other {{count} settings}}",
  "edge.settingsSecret":
    "{count, plural, one {{count} setting} other {{count} settings}} · {secret, plural, one {{secret} secret} other {{secret} secret}}",
  "shared.diagramTitle": "{title} (shared)",
  // The page shown when a view crashes.
  "common.crashed":
    "Something went wrong in {view, select, gallery {the stencil library} canvas {the diagram} lab {the Lab} other {the tutorials}}.",
  "common.crashedDownload":
    "Part of the app couldn't be downloaded. This usually happens after an update: reloading fixes it.",
  "common.crashedDiagram":
    "Your other diagrams are safe. If this one keeps failing, its saved edits may be the cause: clearing them restores the original.",
  "common.crashedOther": "Try again, or open the stencil library.",
  "common.reload": "Reload",
  "common.clearSavedEdits": "Clear saved edits for this diagram",
  "common.openStencils": "Open stencils",
  "storage.nearlyFull":
    "Your diagrams use {percent} of this browser's storage. Delete or export ones you don't need, so new edits can be saved.",
  "storage.full":
    "The browser's storage for this site is full or blocked, so the diagram couldn't be kept. Delete diagrams you don't need (File → Your diagrams…) or export this one to keep it.",
  "storage.editsNotSaved":
    "This browser can't save your edits (storage is full or blocked). They're kept until you leave: use File → Save or Export to keep them, or delete diagrams you don't need (File → Your diagrams…).",
  // After deleting a diagram or making it private, when its version history couldn't be deleted along with it.
  "storage.versionsLeft":
    "This diagram's earlier versions couldn't be deleted yet. Live Diagrams tries again the next time you open it.",
  "storage.unreadable": "That diagram couldn't be read.",
  // {title} is only there for exactly one, so it belongs in =1 alone.
  "storage.retiredEdits":
    "{count, plural, =1 {Your edits to \"{title}\", an example that has been replaced, couldn't be moved to Your diagrams: this browser's storage is full. Download them now, or free up space (File → Your diagrams…) and reload.} other {Your edits to {count} examples that have been replaced couldn't be moved to Your diagrams: this browser's storage is full. Download them now, or free up space (File → Your diagrams…) and reload.}}",
  "storage.downloadEdits": "Download edits",
  // A diagram embedded in another web page.
  "embed.exampleFailed": "Couldn't load that example. Check your connection and reload.",
  "embed.private":
    "This diagram is private, so it can't be shown in an embed. Ask its owner for an Interactive HTML file instead.",
  "embed.noExample": "There's no example called “{name}”.",
  "embed.noDiagram": "This embed doesn't say which diagram to show. In File ▸ Share…, copy the embed code again.",
  "embed.openCopy": "Open an editable copy in {app}",
  "embed.locked": "This diagram is password-protected.",
  "embed.enterPassword": "Enter password",
  "embed.madeWith": "Made with Live Diagrams",
  "embed.hostOnly": "This viewer shows a diagram supplied by the page that embeds it. Open that page instead.",
  "embed.waiting": "Waiting for the diagram…",
  // The tooltip of a dotted dependency line: its kind, then what the service it starts from does over it
  // ("Secret · reads secrets"). The other end isn't named.
  "dependencyCard.config": "Config · reads config",
  "dependencyCard.secrets": "Secret · reads secrets",
  "dependencyCard.identity": "Identity · gets tokens",
  "dependencyCard.telemetry": "Telemetry · sends telemetry",
  "dependencyCard.deploy": "Deploys · rolls out changes",
  "dependencyCard.startup": "Read at startup and refreshed, not on every request, so no messages flow over it.",
  "dependencyCard.appConfig": "Each app looks these up with its own identity; App Configuration never calls Key Vault.",
  "dependencyCard.parameterStore":
    "Parameter Store passes these through to Secrets Manager; the caller still needs access to the secret.",
  "dependencyCard.references": "Entries in the config store reference these secrets.",
  // The headings of the card that lists the settings a connection carries.
  "dependencyCard.settingsHead": "Settings read",
  "dependencyCard.secretsHead": "Secret references",
  // The tooltip of a connection that a firewall rule blocks.
  "dependencyCard.deny": "Firewall rule: deny. What's routed here is blocked",
  // Read after a setting's name by screen readers.
  "dependencyCard.secret": "(secret)",
  "dependencyCard.more": "{count, plural, one {+{count} more} other {+{count} more}}",
  // Follows a lock icon: what the lock beside a setting means.
  "dependencyCard.reference": "= a secret reference, looked up in a secret store",
  "inspector.relationStartup": "Read at startup and refreshed, not on every request, so no messages flow over it.",
  "inspector.relationIdentity": "Who it authenticates as. No messages flow here in Live.",
  "inspector.relationTelemetry": "Logs, metrics and traces. No messages flow here in Live.",
  "inspector.relationDeploy": "Changes it: CI/CD, IaC, GitOps. No messages flow here in Live.",
  "inspector.relationDepends": "Needed to start or connect. No messages flow here in Live.",
  // The two tabs of a description's text box: the formatted text, and writing it.
  "inspector.markdownPreview": "Preview",
  "inspector.markdownEdit": "Edit",
  // Beside those tabs: what the keys do while editing, or that a click starts editing.
  "inspector.markdownKeys": "Ctrl+B bold · Ctrl+I italic · Ctrl+K link",
  "inspector.markdownClick": "Click to edit",
  "inspector.markdownEmpty": "Click to edit…",
  // A connection whose label opens the settings it carries.
  "edge.showSettings": "{label}: show settings",
  // A mark on a run's timeline: a scripted step on the node {node}. Its status or a setting changes, messages are sent
  // in, or one is traced.
  "planning.markerStep":
    "{kind, select, status {status} props {setting} inject {inject} trace {trace} other {}}: {node}",
  // Newer traces: a file of traces opened over a diagram of the same system. First a question (update this diagram, or
  // draw a new one), then Compare versions' view, where a person ticks what to take over. "Traces" are recorded requests
  // exported from tools such as OpenTelemetry, Jaeger, Tempo and Zipkin.
  "tracesUpdate.title": "Newer traces",
  "tracesUpdate.askTitle": "Is this the same system?",
  // {count} services are named in the file; {matched} of them are in the open diagram.
  "tracesUpdate.askText":
    "{count, plural, one {The one service in {file} is in “{title}”.} other {{matched, number} of the {count, number} services in {file} are in “{title}”.}}",
  "tracesUpdate.askNone":
    "{count, plural, one {The one service in {file} isn't in “{title}”.} other {None of the {count, number} services in {file} are in “{title}”.}}",
  "tracesUpdate.update": "Update this diagram",
  "tracesUpdate.updateDesc": "See what changed, then choose what to take over",
  "tracesUpdate.matchByHand": "Match them yourself",
  "tracesUpdate.matchByHandDesc": "Say which service is which component",
  "tracesUpdate.new": "New diagram",
  "tracesUpdate.newDesc": "Draw these traces on their own and leave this diagram as it is",
  // Choosing the file, when the command was used instead of dropping one.
  "tracesUpdate.choose": "Choose a trace file",
  "tracesUpdate.dropHint": "Or drop it here. Exports from OpenTelemetry, Jaeger, Tempo and Zipkin work.",
  "tracesUpdate.onDevice": "The file is read on this device and isn't kept.",
  "tracesUpdate.reading": "Reading {name}…",
  "tracesUpdate.notTraces": "{name} holds no traces that this app can read.",
  "tracesUpdate.tooLarge": "{name} is too large. Export a shorter time: a few minutes are enough.",
  "tracesUpdate.unreadable": "The file couldn't be read. Try again.",
  "tracesUpdate.noDiagram": "Open the diagram of this system first.",
  // The two sides of the comparison, in its heading: "Diagram: Online shop", "Traces: shop.json".
  "tracesUpdate.diagram": "Diagram",
  "tracesUpdate.traces": "Traces",
  "tracesUpdate.canvas": "The diagram with everything the traces would change",
  // What the file covers: "24 Dec, 09:00 to 09:15 · 9,000 requests in 9,000 traces".
  "tracesUpdate.covers":
    "{period} · {requests, plural, one {# request} other {# requests}} in {traces, plural, one {# trace} other {# traces}}",
  "tracesUpdate.fewRequests":
    "That's too few requests to tell a change from chance. Differences are listed with their counts.",
  "tracesUpdate.tooMany":
    "{count, plural, one {# new component is} other {# new components are}} too many to add here. Open the file as a new diagram to choose which ones to draw.",
  // A pair that could be the same: the file's {name} and the diagram's {component}.
  "tracesUpdate.hint": "Is <b>{name}</b> in the traces your <b>{component}</b>?",
  "tracesUpdate.same": "Same component",
  "tracesUpdate.notSame": "Not the same",
  "tracesUpdate.unsure":
    "{count, plural, one {# name in the traces fits several components and is left out. Choose one under Matches.} other {# names in the traces fit several components and are left out. Choose for them under Matches.}}",
  // The two lists beside the drawing: what would change, and which name in the file is which component.
  "tracesUpdate.lists": "What to show",
  "tracesUpdate.changes": "Changes",
  "tracesUpdate.matches": "Matches",
  // The groups of changes, each with a line that explains it.
  "tracesUpdate.groupNew": "New in these traces",
  "tracesUpdate.groupMeasured": "Measurements",
  "tracesUpdate.groupHand": "Changed by hand",
  "tracesUpdate.groupHandHint": "Someone set these. Tick one to replace it with what the traces say.",
  "tracesUpdate.groupUnseen": "Not in these traces",
  "tracesUpdate.groupUnseenHint":
    "The file doesn't mention them. They may just have had no traffic. Tick one to remove it from the diagram.",
  "tracesUpdate.groupClose": "Too close to call",
  "tracesUpdate.groupCloseHint": "Chance or too few requests can explain these.",
  "tracesUpdate.takeAll": "Take over all: {group}",
  "tracesUpdate.removeAll": "Remove all: {group}",
  // A checkbox beside one change.
  "tracesUpdate.take": "Take over: {name}",
  "tracesUpdate.remove": "Remove: {name}",
  // Below a change: what its numbers rest on.
  "tracesUpdate.basis": "{count, plural, one {From # request} other {From # requests}}",
  "tracesUpdate.basisBoth": "{count, plural, one {From # request} other {From # requests}}, {before, number} last time",
  "tracesUpdate.partial":
    "The file may hold only part of the traffic, so this rate may be too low. Tick it if the file holds everything.",
  "tracesUpdate.follows": "Keeps up with the new rate",
  "tracesUpdate.scales": "Would grow or shrink with the new rate",
  // Under a component, or a connection, that could be removed. {routers} are the names of one or more components.
  "tracesUpdate.routed":
    "{rules, plural, =0 {Also leaves the route table of {routers}.} one {Also leaves the route table of {routers}, with # rule that has nowhere else to send.} other {Also leaves the route table of {routers}, with # rules that have nowhere else to send.}}",
  // Why something can't be removed now, beside its disabled checkbox. {names} are names of components.
  "tracesUpdate.keptForScaling": "Can't be removed while the scaling of {names} depends on it.",
  // The callers look in this cache first, and call their database when it isn't there.
  "tracesUpdate.keptForLookup": "Can't be removed while calls from {names} look in the cache first.",
  // {names} are titles of saved simulations.
  "tracesUpdate.keptForSimulation": "Can't be removed while a saved simulation changes its settings: {names}.",
  "tracesUpdate.kept": "Can't be removed while something else in the diagram needs it.",
  // Under a component. {name} is a service's name in the trace file. Ticked, the app will know it by that name.
  "tracesUpdate.calls": "Called {name} in these traces. Remembered for the next ones.",
  "tracesUpdate.usedBy": "{count, plural, one {# simulation uses it} other {# simulations use it}}",
  // The status of something the file doesn't mention, and how many there are.
  "tracesUpdate.statusUnseen": "Not in these traces",
  "tracesUpdate.countUnseen": "{count, plural, one {# not in the traces} other {# not in the traces}}",
  "tracesUpdate.none": "Nothing to take over",
  "tracesUpdate.noneDesc": "These traces match the diagram.",
  "tracesUpdate.noReal": "No real changes",
  "tracesUpdate.noRealDesc": "What differs is within chance.",
  // The list of matches: a name in the file, then a menu with the diagram's components and these choices.
  "tracesUpdate.matchesHint": "Each name in the traces, and the component it is in this diagram.",
  "tracesUpdate.newComponent": "A new component",
  "tracesUpdate.chooseOne": "Choose…",
  "tracesUpdate.leaveOut": "Leave it out",
  "tracesUpdate.components": "Components",
  // Why a name was matched to its component, or wasn't.
  "tracesUpdate.byImport": "From an earlier import",
  "tracesUpdate.byName": "Same name",
  "tracesUpdate.byConnections": "Same connections",
  "tracesUpdate.byYou": "Your choice",
  "tracesUpdate.byNone": "Not in the diagram",
  "tracesUpdate.bySeveral": "Fits several components: {names}",
  "tracesUpdate.byCovered": "The diagram has its own callers",
  "tracesUpdate.apply": "{count, plural, one {Take over # change} other {Take over # changes}}",
  "tracesUpdate.done":
    "{count, plural, one {# change taken over from {file}.} other {# changes taken over from {file}.}}",
  "tracesUpdate.undo": "Undo",
  "tracesUpdate.refused": "Nothing was changed: this room doesn't take the changes. You may only be able to view it.",
  // Another diagram is open by now, or none.
  "tracesUpdate.otherDiagram": "Nothing was changed: the diagram this was for isn't open any more.",
  "tracesUpdate.stale":
    "The diagram changed while you were comparing it. Reopen the trace file to review the latest diagram.",
  "tracesUpdate.failed": "The changes couldn't be taken over. Your diagram is as it was.",
  // Compare versions: a full-screen, read-only view of what differs between two versions of a diagram, on the canvas
  // and as a list. The setting names below fill gaps: most come from the inspector's own words. A line of the list
  // reads "Max deliveries: 3 → 5".
  "compare.chooseSubtitle": "What should “{title}” be compared with?",
  // Choices of what to compare with, each with a line below it that says when that version is from.
  "compare.savedVersion": "The file as last saved",
  "compare.savedVersionAgo": "{file} · {when}",
  "compare.openedVersion": "As first opened",
  "compare.openedVersionDesc": "Before any changes made in this browser",
  "compare.beforeAi": "Before the last AI edit",
  "compare.anotherFile": "A file on this device…",
  "compare.anotherFileDesc": "Any format this app can open",
  "compare.findDiagram": "Find a diagram",
  "compare.noSuchDiagram": "None of your diagrams is called that.",
  "compare.noOthers": "You have no other diagrams in this browser.",
  "compare.noDiagram": "That diagram couldn't be read.",
  "compare.notReadable": "{file} couldn't be read: {reason}",
  "compare.fileUnreadable": "The file couldn't be read. Try again.",
  "compare.tooLarge": "{file} is too large to compare.",
  "compare.fileGone": "The saved file couldn't be read. It may have moved, or the browser may not have access.",
  // The two versions, in the heading: "Older: Orders (as last saved)".
  "compare.older": "Older",
  "compare.newer": "Newer",
  "compare.now": "{title} (now)",
  "compare.versionSaved": "{title} (as last saved)",
  "compare.versionOpened": "{title} (as first opened)",
  "compare.versionBeforeAi": "{title} (before the last AI edit)",
  "compare.swap": "Swap older and newer",
  "compare.another": "Another version…",
  // How many things differ, beside the sign that marks them on the canvas (+, −, ~).
  "compare.countAdded": "{count, plural, one {# added} other {# added}}",
  "compare.countRemoved": "{count, plural, one {# removed} other {# removed}}",
  "compare.countChanged": "{count, plural, one {# changed} other {# changed}}",
  "compare.countMoved": "{count, plural, one {# moved} other {# moved}}",
  // What happened to one thing, read out with its name.
  "compare.statusAdded": "Added",
  "compare.statusRemoved": "Removed",
  "compare.statusChanged": "Changed",
  "compare.statusMoved": "Moved",
  "compare.showMoves": "{count, plural, one {Show # move} other {Show # moves}}",
  "compare.showMovesHint": "Things that only moved, were resized or whose line bends elsewhere",
  "compare.guess": "{count, plural, one {Match # thing by name} other {Match # things by name}}",
  "compare.guessHint":
    "Their ids differ between the versions, so they're paired by name, kind and connections. That's a guess.",
  "compare.guessed": "matched by name",
  "compare.same": "No differences",
  "compare.sameDesc": "Both versions hold the same diagram, settings included.",
  "compare.onlyMoves": "Only the layout differs",
  "compare.onlyMovesDesc":
    "{count, plural, one {# thing moved. Nothing else changed.} other {# things moved. Nothing else changed.}}",
  // The list of differences and its buttons.
  "compare.list": "Differences",
  "compare.canvas": "Both versions, drawn together",
  "compare.previous": "Previous change",
  "compare.next": "Next change",
  "compare.position": "Position",
  "compare.total": "{count, plural, one {# change} other {# changes}}",
  "compare.ofTotal": "{index, number} of {total, number}",
  "compare.stepped": "{index, number} of {total, number}: {name}, {status}",
  "compare.more": "{count, plural, one {Show # more setting} other {Show # more settings}}",
  "compare.less": "Show fewer settings",
  "compare.copyText": "Copy as text",
  "compare.copyMarkdown": "Copy as Markdown",
  "compare.copied": "List of changes copied",
  "compare.copyFailed": "The list wasn't copied: the browser refused. Try again.",
  "compare.exportFailed": "The picture couldn't be made. Try again.",
  // A message shown when an error in the app closed the comparison. The open diagram isn't affected.
  "compare.failed": "The comparison stopped working and was closed. Your diagram is as it was.",
  "compare.fit": "Show everything",
  "compare.zoomIn": "Zoom in",
  "compare.zoomOut": "Zoom out",
  "compare.kindDiagram": "Diagram",
  "compare.kindNodes": "Components",
  "compare.kindEdges": "Connections",
  "compare.kindGroups": "Boundaries",
  "compare.kindAnnotations": "Annotations",
  "compare.kindSimulations": "Simulations",
  // One line of the copied list, and of the list on screen: a setting and how it changed.
  "compare.line": "{setting}: {change}",
  "compare.lineShown": "{setting}: <b>{change}</b>",
  // A setting that changed ("3 → 5"), or a connection named by its two ends. {arrow} is "→", or "←" in a language that
  // reads from right to left: the app puts it in.
  "compare.fromTo": "{before} {arrow} {after}",
  "compare.notSet": "not set",
  // After the name of something in a list: "Rule 2: added".
  "compare.itemAdded": "added",
  "compare.itemRemoved": "removed",
  // The heading of the copied list.
  "compare.summaryTitle": "Changes from {older} to {newer}",
  "compare.typed": "{name} ({type})",
  "compare.wholeDiagram": "The diagram itself",
  // A boundary without a name.
  "compare.unnamed": "Untitled",
  "compare.moved": "moved",
  "compare.movedTogether": "everything moved together",
  // Settings of a file this app has no words for, listed by their raw names.
  "compare.otherData": "Other data",
  "compare.from": "From",
  "compare.to": "To",
  // Whether the app worked something out by itself or a person chose it.
  "compare.relationChosenBy": "Relationship chosen by",
  "compare.groupChosenBy": "Consumer group chosen by",
  "compare.byApp": "the app",
  "compare.byPerson": "a person",
  // Which of two overlapping things is drawn on top.
  "compare.stacking": "Drawing order",
  "compare.stackingChanged": "changed",
  "compare.annotationKind": "Type",
  "compare.networkDelay": "Network delay, one way",
  "compare.connections": "Connections",
  "compare.querySlots": "Queries at the same time",
  // Where a failed message is retried from: put back on its queue, or handled again on the spot.
  "compare.redeliverFrom": "Failed messages",
  "compare.redeliverQueue": "go back to the queue",
  "compare.redeliverInPlace": "are retried on the spot",
  "compare.presetVersion": "Preset version",
  "compare.modelVersion": "Model version",
  "compare.endpoints": "Endpoints",
  "compare.endpoint": "Endpoint {address}",
  // A limit on how much may be asked in a time window, counted in {unit} (requests, tokens…).
  "compare.quota": "Limit {number, number} ({unit})",
  "compare.quotaUnit": "Counted in",
  "compare.quotaAmount": "Amount",
  "compare.quotaWindow": "Every",
  "compare.quotaMethod": "Method",
  "compare.quotaBurst": "Burst",
  "compare.sharedWith": "Shared limit",
  "compare.sharedConcurrency": "Shared concurrency",
  "compare.sharedLimits": "Shared limits",
  "compare.sharedLimit": "Shared limit {name}",
  // What one request uses up of each limit: tokens, bytes…
  "compare.costPerRequest": "Used per request",
  "compare.tokens": "Tokens",
  "compare.costPoints": "Cost points",
  "compare.bytes": "Bytes",
  "compare.weight": "Weight",
  "compare.ruleMatching": "Rule {number, number}: {match}",
  "compare.requestRoute": "Request route {name}",
  // The colour and marker a request route is drawn with.
  "compare.routeLook": "Colour and marker",
  "compare.prices": "Prices",
  "compare.ownPrices": "Prices for this component only",
  "compare.pricesFor": "Typed for",
  "compare.checksOff": "Checks turned off",
  "compare.checksIgnored": "Ignored findings",
  "compare.checkIgnored": "Ignored finding: {check}, {name}",
  "compare.check": "Check",
  "compare.reason": "Reason",
  // Autoscaling, beyond what the inspector shows as fields (its policy is edited as JSON there).
  "compare.scaledBy": "Scaled by",
  "compare.notSimulated": "Not simulated",
  "compare.notSimulatedWhy": "Not simulated because",
  "compare.moreControllers": "More scaling policies",
  "compare.container": "Container",
  "compare.startupJitter": "Startup delay spread",
  "compare.requestDefaults": "Requests taken from the limits",
  "compare.resumeAutoscaling": "Goes back to autoscaling",
  "compare.idleReplicas": "Replicas when idle",
  "compare.alarmMargin": "Margin below the target to scale in",
  "compare.concurrencyWindows": "Concurrency windows",
  "compare.readinessDelay": "Initial readiness delay",
  "compare.cpuInitialization": "CPU initialization period",
  "compare.metricSource": "Metric source",
  "compare.metricDelay": "Metric delay",
  "compare.utilization": "Utilization",
  "compare.targetPercent": "Target (% of request)",
  "compare.targetPerPod": "Target (per pod)",
  "compare.albRequests": "Load balancer requests per minute",
  "compare.httpQueue": "Queued HTTP requests",
  "compare.triggerType": "Trigger",
  "compare.cachedMetrics": "Use cached metrics",
  "compare.idleConsumers": "Allow idle consumers",
  "compare.countInFlight": "Count messages in flight",
  "compare.countDelayed": "Count delayed messages",
  "compare.leaveOutUnacknowledged": "Leave out unacknowledged messages",
  "compare.protocol": "Protocol",
  "compare.scalingFallback": "When the metric can't be read",
  "compare.failuresBefore": "Failures before it applies",
  "compare.fallbackBehaviour": "Replicas are",
  "compare.targetTracking": "Target tracking",
  "compare.neverScaleIn": "Never scale in",
  "compare.stepScaling": "Step scaling",
  "compare.comparison": "Comparison",
  "compare.evaluationPeriods": "Periods before it acts",
  "compare.steps": "Steps",
  "compare.step": "Step {number, number}",
  "compare.stepFrom": "From",
  "compare.stepTo": "To",
  "compare.adjustment": "Adjustment",
  // How a scaling step's number is used: added, added as a share, or taken as the new total.
  "compare.changeBy": "Change by a number",
  "compare.changeByPercent": "Change by a percentage",
  "compare.changeTo": "Set to a number",
  "compare.smallestChange": "Smallest change",
  "compare.scaleRules": "Scale rules",
  "compare.scaleRule": "{direction, select, in {Scale in on {metric}} other {Scale out on {metric}}}",
  "compare.scaleDirection": "Direction",
  // More and fewer instances.
  "compare.scaleOut": "Scale out",
  "compare.scaleIn": "Scale in",
  "compare.selectPolicy": "When several policies apply",
  "compare.scalingPolicies": "Policies",
  "compare.scalingPolicy": "{amount} every {time}",
  // Simulations: what a list line calls a traffic profile, a timeline step or an expectation.
  "compare.dotScale": "Messages per dot",
  "compare.trafficTimes": "Traffic ×",
  "compare.capacityTimes": "Capacity ×",
  "compare.startsAs": "{name} starts as",
  "compare.duringSimulation": "{name}, in this simulation",
  "compare.trafficNamed": "Traffic “{name}”",
  "compare.trafficFrom": "Traffic from {name}",
  "compare.stages": "Stages",
  "compare.stage": "{time} to {rate}/s",
  // A step of the timeline: "At 5 s: Take down: Zone A".
  "compare.stepAt": "At {time}: {action}",
  "compare.stepNote": "note “{text}”",
  "compare.stepStatus": "{name} is {status}",
  "compare.stepSetting": "settings of {name} change",
  "compare.stepInject": "messages are sent into {name}",
  "compare.stepTrace": "a message is traced at {name}",
  "compare.drill": "Drill preset",
  "compare.focus": "Highlighted",
  "compare.expectationNamed": "Expectation “{name}”",
  "compare.expectationNumber": "Expectation {number, number}",
  // Under the counts of differences: plays both versions with the same traffic and shows their numbers.
  "compare.runs": "Compare how they run",
  "compare.runsHint": "Play both with the same traffic and see the numbers side by side",
  // Back from there to the list of differences.
  "compare.runsBack": "Show the list of differences",
  // Compare how they run: the numbers of both versions side by side, never which one is better.
  // Above the table when it's copied. {older}, {newer}: file names, or titles.
  "compareRuns.title": "How {older} and {newer} run",
  "compareRuns.measured": "Measured",
  // Beside what was played: one of the next two messages, or a simulation's name.
  "compareRuns.traffic": "Traffic",
  "compareRuns.freePlay": "Free play, as in the older version",
  "compareRuns.trafficIn": "{title} ({side, select, older {older version} other {newer version}})",
  "compareRuns.running": "Playing run {done, number} of {total, number}…",
  "compareRuns.cancelled": "Cancelled. Both versions have to be played to compare them.",
  // {time}: "75 s". How long the longest run lasted, in simulated time.
  "compareRuns.lead":
    "{count, plural, one {# message} other {# messages}}, up to {time} of simulated time, played {runs, plural, one {# time} other {# times}} with each version.",
  "compareRuns.nothing": "There is no traffic that can be the same in both versions.",
  "compareRuns.tooMuch": "This traffic makes too many messages, or takes too long, to be played here.",
  "compareRuns.failed": "Something went wrong, so there are no numbers to compare.",
  // The rows. {name}: a component that sends requests and waits for answers.
  "compareRuns.requests": "Requests from {name}",
  // What became of them, one after the other. {count}: a number, or "40 to 52". {share}: a percentage, or two.
  "compareRuns.answered": "{count} answered ({share})",
  "compareRuns.byFallback": "{count} answered by a fallback",
  "compareRuns.failedToo": "{count} failed",
  "compareRuns.lost": "{count} lost",
  "compareRuns.waiting": "{count} still waiting",
  // What a component did with messages, with "failed" and "lost" from above.
  "compareRuns.processed": "{count} processed",
  "compareRuns.rejected": "{count} turned away",
  "compareRuns.blocked": "{count} blocked",
  "compareRuns.p50": "Response time at {name}, half within",
  "compareRuns.p95": "Response time at {name}, 95% within",
  // {time}: "324 ms". {count}: how many requests it was measured on.
  "compareRuns.measuredFrom": "{time} (requests: {count})",
  "compareRuns.backlog": "Largest backlog",
  // How many waited, and at which component.
  "compareRuns.at": "{count} at {name}",
  // About an expectation of a simulation.
  "compareRuns.metIn": "Met in {count, number} of {runs, number} runs",
  // From the lowest to the highest of one version's runs: "40 to 52".
  "compareRuns.range": "{low} to {high}",
  // Heading of the lower table.
  "compareRuns.use": "Used in a month of this traffic",
  // {date}: the day the prices were typed.
  "compareRuns.cost": "Cost, at the newer version's prices of {date}",
  // Heading of the list under the tables: the messages from here to "How it was measured".
  "compareRuns.notes": "Good to know",
  "compareRuns.quick":
    "Response times include requests that failed or were blocked, often quickly. So a shorter time can also mean that more went wrong.",
  "compareRuns.cut": "A run was stopped before the simulation was over.",
  "compareRuns.scale":
    "A dot stands for up to {count, plural, one {# message} other {# messages}} here. So small limits count less exactly, and what became of requests can't be told.",
  "compareRuns.rate": "{name} sends {older}/s, as in the older version. In the newer version it is set to {newer}/s.",
  // {names}: components, here and below.
  "compareRuns.settings":
    "The simulation has settings of its own for {names}. They replace those of both versions, so a difference there doesn't show.",
  "compareRuns.model":
    "The versions play by different revisions of the simulation model. That alone can make a difference.",
  "compareRuns.silent": "Nothing is sent from {names}: only in one version, or asking for other things in each.",
  "compareRuns.unchecked":
    "Expectation “{label}” couldn't be checked in {side, select, older {the older version} other {the newer version}}.",
  "compareRuns.waits": "Requests from {names} aren't counted, because not everything sent there waits for an answer.",
  "compareRuns.moreRows":
    "{count, plural, one {# more source or component has} other {# more sources or components have}} no row here.",
  "compareRuns.useSteady":
    "Monthly use needs traffic at one steady rate from start to end, without other changes on the timeline.",
  "compareRuns.useUnknown": "Monthly use isn't known, or not fully, for {names}.",
  // {title}: a simulation, with its version where it matters. {name}: a component, boundary or connection.
  "compareRuns.refusedUneven":
    "{title} can't be played on both: {name} isn't in both versions, or doesn't send the same.",
  // {reason}: a sentence of its own.
  "compareRuns.refusedInvalid": "{title} can't be played on both. {reason}",
  "compareRuns.about": "How it was measured",
  "compareRuns.aboutRuns":
    "{runs, plural, one {# run} other {# runs}} of each version: in each pair, both got the same messages with the same luck, and the next pair had other luck. Where the runs gave different numbers, the lowest and the highest are shown: the further apart, the more is chance.",
  "compareRuns.aboutCounts":
    "These are the simulation's own counters, as in Live, not numbers of a real system. A message that is delivered twice is processed twice. A backlog can also be short because less got there. Monthly use is calculated from the rate of this traffic.",
  "compareRuns.copied": "Table copied as Markdown",
  // Review comments: short conversations on a component, a connection or a place on the canvas. They're saved in the
  // diagram's file. "Resolved" means dealt with; "open" means not yet.
  "comments.title": "Comments",
  "comments.empty": "No comments yet. Right-click something and choose Comment, or select it and press M.",
  // The same list for someone who can only read.
  "comments.none": "No comments.",
  // {count} is all comments of the diagram; the list was showing some of them.
  "comments.showAll": "Show all {count}",
  "comments.resolvedCount": "Resolved ({count})",
  // Under the list of comments: where they end up.
  "comments.goesAlong":
    "Comments are saved in the diagram's file. A shared link includes them unless you leave them out. Pictures and embeds never show them.",
  "comments.removeAll": "Remove all comments",
  "comments.removedAll": "All comments removed",
  "comments.replies": "{count, plural, one {# reply} other {# replies}}",
  // A comment someone typed and didn't send. A short label.
  "comments.draft": "Not sent",
  // Headings: what a comment is on, when it isn't on a thing with a name.
  "comments.onCanvas": "A place on the canvas",
  "comments.onDiagram": "The whole diagram",
  // {name} is a component that was deleted; its comments are kept.
  "comments.gone": "{name} (deleted)",
  "comments.goneUnnamed": "Something deleted",
  // Above a comment someone was still typing when the component it's about was deleted. The buttons under it: send it
  // as a comment on the whole diagram, copy its text, or throw it away.
  "comments.lost": "What this was about was deleted. You haven't sent your comment yet.",
  // Above what someone was typing when the host took their right to edit away. Under it: Copy and Discard comment.
  "comments.viewOnly": "You can only view this diagram now, so this can't be sent. Copy it to keep it.",
  "comments.sendWhole": "Comment on the diagram",
  "comments.copy": "Copy",
  "comments.discard": "Discard comment",
  "comments.copied": "Comment copied",
  "comments.copyFailed": "Couldn't copy. Select the text and copy it yourself.",
  // Said when a component with {count} comments was deleted.
  "comments.kept":
    "{count, plural, one {# comment stays in the list of comments} other {# comments stay in the list of comments}}",
  "comments.show": "Show",
  // A marker's tooltip, and what screen readers say for it. {name} is the thing it's on.
  "comments.marker": "{name}: {count, plural, one {# open comment} other {# open comments}}",
  "comments.markerSeveral": "{count, plural, one {# open comment here} other {# open comments here}}",
  // Both at one marker: {count} open comments of anyone, and {drafts} you typed and didn't send.
  "comments.markerMixed":
    "{count, plural, one {# open comment here} other {# open comments here}}, {drafts, plural, one {# you haven't sent} other {# you haven't sent}}",
  "comments.markerDraft": "{name}: a comment you haven't sent",
  "comments.markerDrafts": "{count, plural, one {# comment you haven't sent} other {# comments you haven't sent}}",
  "comments.messages": "This conversation",
  "comments.newLabel": "Write a comment",
  "comments.replyLabel": "Reply",
  "comments.editLabel": "Edit your comment",
  // Buttons that send a new comment, and an answer.
  "comments.send": "Comment",
  "comments.reply": "Reply",
  "comments.save": "Save",
  "comments.edit": "Edit",
  "comments.delete": "Delete",
  // The same two buttons for screen readers. {text} is the start of the comment.
  "comments.editNamed": "Edit “{text}”",
  "comments.deleteNamed": "Delete “{text}”",
  "comments.edited": "edited",
  "comments.deleted": "Comment deleted",
  // Stands where a comment was, between the others.
  "comments.wasDeleted": "Deleted comment",
  "comments.resolve": "Resolve",
  "comments.reopen": "Reopen",
  "comments.resolved": "Resolved. It stays in the list of comments.",
  "comments.undo": "Undo",
  // Followed by how long ago: "Resolved by Mira 5 min ago", "Resolved 5 min ago".
  "comments.resolvedBy": "Resolved by {name}",
  "comments.resolvedTag": "Resolved",
  "comments.another": "Start another comment here",
  "comments.showResolved": "Resolved here: {count}",
  // The writer of a comment that has no name with it.
  "comments.noName": "No name",
  "comments.yourName": "Your name",
  "comments.nameNote":
    "Shown with your comments and kept on this device. Anyone can type any name, so it proves nothing.",
  "comments.nameMissing": "Type a name first, so others know who's asking.",
  "comments.as": "Commenting as {name}.",
  "comments.changeName": "Change",
  "comments.left": "{count, plural, one {# character left} other {# characters left}}",
  "comments.full": "This diagram has as many comments as it can hold. Remove some first.",
  // Challenges (src/challenges): small systems with a problem, on the Tutorials page. The person changes the diagram
  // and presses "Test my fix"; goals say whether it works. Plain and friendly, no jokes. Names in this block, such as
  // Shoppers and Packers, are the components on the challenge's diagram: use the same words for them everywhere.
  // In the command palette: opens a broken system to fix.
  "challenge.palette.title": "Challenge: {title}",
  "challenge.section": "Challenges",
  "challenge.sectionIntro": "Something is broken. Fix it your way: any design that meets the goals is right.",
  "challenge.count": "{solved} of {total} solved",
  "challenge.level": "{level, select, easy {Easy} medium {Medium} other {Hard}}",
  "challenge.solved": "Solved",
  "challenge.open": "Try it",
  "challenge.openAgain": "Open again",
  // Read by screen readers for the button on a challenge's row.
  "challenge.openNamed": "{action}: {title}. {state}",
  "challenge.exit": "Leave the challenge",
  "challenge.startOver": "Start over",
  "challenge.startOverDone": "Back to the start.",
  "challenge.chip": "Challenge",
  "challenge.unknown": "There's no challenge called “{id}”.",
  "challenge.goals": "Goals",
  "challenge.replicasGoal":
    "At most {max, plural, one {# replica} other {# replicas}} in all, over every service. You have {count, number}.",
  "challenge.watchFail": "Watch it fail",
  "challenge.watch": "Watch it run",
  "challenge.watchGoal": "Watch what happened",
  "challenge.test": "Test my fix",
  "challenge.testing": "Testing…",
  "challenge.stop": "Stop",
  "challenge.held": "Holds",
  "challenge.failed": "Doesn't hold yet",
  "challenge.notTested": "Not tested",
  "challenge.stale": "This is from before your last change.",
  "challenge.unfinished": "The test couldn't finish, so it says nothing about your fix. Try again.",
  // {held} of the {total} goals hold.
  "challenge.some": "{held, number} of {total, number} goals hold. Every goal has to.",
  "challenge.solvedTitle": "Solved!",
  "challenge.solvedCost":
    "Your fix runs on {count, plural, one {# replica} other {# replicas}}. The broken system had {before, number}.",
  "challenge.next": "Next challenge",
  "challenge.allSolved": "You've solved every challenge.",
  "challenge.shareSolution": "Share my solution…",
  "challenge.copyLink": "Copy link to this challenge",
  "challenge.linkCopied": "Link copied. It opens this challenge from the start.",
  "challenge.linkFailed": "Couldn't copy the link. It's the address of this page.",
  "challenge.hint": "Give me a hint",
  "challenge.nextHint": "Another hint",
  "challenge.hints": "Hints",
  "challenge.fold": "Fold the challenge",
  "challenge.unfold": "Unfold the challenge",
  "challenge.sandbox": "Your own diagrams stay as they are. This attempt is kept in this browser.",
  "challenge.sandboxPrivate":
    "Your own diagrams stay as they are. This attempt is private, so it's gone when you leave.",
  // Shown with every challenge. “Checks” and “What breaks first?” are the app's own tools, by their names.
  "challenge.toolsHint":
    "Checks and “What breaks first?” work here too. They say what's wrong, and leave the fix to you.",
  // In Reset progress, next to "Everything".
  "challenge.resetToo": "Your solved challenges and the attempts you left go too.",
  "challenge.rules": "What can't change",
  "challenge.rulesText":
    "How much traffic comes, how long each part takes, what one replica does at once, and the test itself. Autoscaling stays off. Everything else is yours: add, remove and connect parts, and change how many there are and how they wait, retry, queue and cache.",
  // {names} lists components or connections, already joined: "Payments and Checkout → Payments".
  "challenge.locked": "You changed {names}, but what you changed is part of the problem. The test puts it back.",
  "challenge.putBack": "Put it back",
  "challenge.putBackDone": "Put back as it was: {names}.",
  // {names} are components the person added; each does the same work as one that was there.
  "challenge.matched": "New, so it works at the same speed as the one you had: {names}.",
  // In {names} above, for the simulation that tests the fix.
  "challenge.theTest": "the test",
  // Why a diagram can't pass, whatever its numbers. {part}, {from} and {to} are components.
  "challenge.missing": "{part} is missing. It's part of the problem, so put it back with Undo.",
  "challenge.around": "Some of the traffic goes around {part}. All of it has to pass through.",
  "challenge.unreached": "Nothing reaches {part}.",
  "challenge.unasked": "Every request from {from} has to wait for an answer from {to}. Now some or all of them don't.",
  // {other} is a database, or a cache without cache rules, which someone put in front of {to}.
  "challenge.answersItself":
    "{cache, select, true {{other} answers by itself, so {to} is never asked. A cache only passes requests on once it has cache rules.} other {{other} answers by itself, so {to} is never asked.}}",
  // In place of "At the worst moment it was … seconds", when no request was ever answered.
  "challenge.nobodyTimed": "Nobody got an answer, so there was nothing to time.",
  // {other} is a service the person added to do {part}'s work, of another kind than {part}.
  "challenge.otherKind":
    "{other} does work meant for {part}, but it's another kind of service, so the test can't tell how fast it would be. To add another {part}, copy it.",
  // Why a goal doesn't hold: a fallback answered, so {part} (a component, such as Products) had no say in it.
  "challenge.standInWhy":
    "{count, plural, one {# answer was} other {# answers were}} a fallback, with nothing from {part}.",
  // In "What can't change". {part} is a component that breaks down during the test.
  "challenge.copies": "A second {part} has the same trouble at the same time.",
  // In "What can't change", where the test puts out a new release.
  "challenge.emptied": "The release makes every cache out of date at the same time, also one you add.",
  "challenge.part.shoppers": "Shoppers",
  "challenge.part.shop": "Shop",
  "challenge.part.orders": "Orders",
  "challenge.part.packers": "Packers",
  "challenge.part.shipped": "Shipped",
  "challenge.part.checkout": "Checkout",
  "challenge.part.mail": "Mail service",
  "challenge.part.inbox": "Inbox",
  "challenge.part.scooters": "Scooters",
  "challenge.part.positions": "Positions",
  "challenge.part.trackers": "Trackers",
  "challenge.part.map": "Map",
  "challenge.part.visitors": "Visitors",
  "challenge.part.page": "Product page",
  "challenge.part.products": "Products",
  "challenge.part.reviews": "Reviews",
  "challenge.part.readers": "Readers",
  "challenge.part.cache": "Page cache",
  "challenge.part.api": "News API",
  "challenge.part.articles": "Articles",
  "challenge.part.payments": "Payments",
  "challenge.part.search": "Search",
  "challenge.part.catalogue": "Catalogue",
  "challenge.part.stock": "Stock",
  "challenge.part.basket": "Basket",
  // Looks for stolen cards and the like, before a payment goes through.
  "challenge.part.fraudCheck": "Fraud check",
  "challenge.part.bank": "Bank",
  // The database of Fraud check: cards that aren't accepted.
  "challenge.part.blocklist": "Blocked cards",
  // A hotel: its guests, and its own people at the desk, both book rooms.
  "challenge.part.guests": "Guests",
  "challenge.part.frontDesk": "Front desk",
  "challenge.part.booking": "Booking",
  "challenge.part.backOffice": "Back office",
  "challenge.part.prices": "Prices",
  "challenge.part.rooms": "Rooms",
  // The database of Rooms: which room is taken when.
  "challenge.part.calendar": "Calendar",
  "challenge.afterTheSale.title": "After the sale",
  "challenge.afterTheSale.problem":
    "A 15-second sale brings eight times the usual orders. They wait in a queue, and the packers are still far behind long after it ends.",
  "challenge.afterTheSale.packed": "15 seconds after the sale, the orders are packed",
  "challenge.afterTheSale.packedWhy":
    "{count, plural, one {Only # order was packed} other {Only # orders were packed}} by then, of about 700.",
  "challenge.afterTheSale.hint1": "Watch the number on the queue. Does it start to fall when the sale ends? How fast?",
  "challenge.afterTheSale.hint2":
    "One packer replica packs 5 orders a second. The sale brings 40 a second for 15 seconds.",
  "challenge.afterTheSale.hint3":
    "Select Packers, open Simulation and raise Replicas. Work out how many clear the queue in 15 seconds.",
  "challenge.afterTheSale.lesson":
    "A queue saves work for later. It doesn't do any of it. What empties it is the difference between how fast the packers work and how fast orders still come in, so that difference decides how long people wait after a rush.",
  "challenge.mailIsDown.title": "The mail is down",
  "challenge.mailIsDown.problem":
    "Checkout sends the confirmation mail before it answers. When the mail service goes down for 8 seconds, nobody can buy anything.",
  "challenge.mailIsDown.checkout": "Every checkout succeeds",
  "challenge.mailIsDown.checkoutWhy": "{count, plural, one {# checkout failed} other {# checkouts failed}}.",
  "challenge.mailIsDown.servedWhy":
    "{count, plural, =0 {No shopper} one {Only # shopper of 250} other {Only # shoppers of 250}} got an answer.",
  "challenge.mailIsDown.quick": "95% of checkouts take less than a second, at any moment",
  "challenge.mailIsDown.quickWhy": "At the worst moment it was {seconds, number} seconds.",
  "challenge.mailIsDown.mail": "Every confirmation mail arrives in the end",
  "challenge.mailIsDown.mailWhy": "{count, plural, one {# mail} other {# mails}} arrived, of 250.",
  "challenge.mailIsDown.hint1": "Does a shopper have to wait until the mail is sent?",
  "challenge.mailIsDown.hint2": "The mail has to wait somewhere while the mail service is down, or it's lost.",
  "challenge.mailIsDown.hint3": "Right-click the connection to Mail service, choose Insert node and pick a queue.",
  "challenge.mailIsDown.lesson":
    "A call only works while the other side is up. A queue in between keeps the work until the other side is back, so an outage there becomes a delay instead of a failure. That suits work nobody is waiting for.",
  "challenge.idleTrackers.title": "Idle trackers",
  "challenge.idleTrackers.problem":
    "Scooters report where they are, and the map falls further and further behind. Someone added trackers, and nothing changed.",
  "challenge.idleTrackers.fresh": "The map is up to date at the end",
  "challenge.idleTrackers.freshWhy":
    "{count, plural, one {# position was} other {# positions were}} still on the way when the run ended.",
  "challenge.idleTrackers.all": "Every position reaches the map",
  "challenge.idleTrackers.allWhy": "{count, plural, one {# position} other {# positions}} reached it, of about 1,350.",
  "challenge.idleTrackers.hint1": "Watch Live, and look at Trackers. How many of them have something to do?",
  "challenge.idleTrackers.hint2": "In a log like Kafka, each partition is read by one replica of a group at a time.",
  "challenge.idleTrackers.hint3":
    "Select Positions, open Simulation and raise Partitions. Then give Trackers as many replicas as the work needs.",
  "challenge.idleTrackers.lesson":
    "In a log, a group can't use more replicas than there are partitions. The rest sit idle. Choose the number of partitions for the busiest day you expect, because adding them later changes which partition a key goes to.",
  "challenge.oneSlowService.title": "One slow service",
  "challenge.oneSlowService.problem":
    "The product page asks Reviews before it answers. For 10 seconds Reviews is ten times slower, and soon every page takes seconds, reviews or not.",
  "challenge.oneSlowService.pages": "Every visitor gets a page",
  "challenge.oneSlowService.pagesWhy": "{count, plural, one {# visitor} other {# visitors}} got an error.",
  "challenge.oneSlowService.servedWhy":
    "{count, plural, =0 {No visitor} one {Only # visitor of 1,000} other {Only # visitors of 1,000}} got a page.",
  "challenge.oneSlowService.fast": "95% of pages take less than a second, at any moment",
  "challenge.oneSlowService.fastWhy": "At the worst moment it was {seconds, number} seconds.",
  "challenge.oneSlowService.reviews": "While Reviews is well, pages show its reviews",
  "challenge.oneSlowService.reviewsWhy":
    "{count, plural, one {# page of 1,000 went} other {# pages of 1,000 went}} out without reviews. About 400 is all the slow spell explains.",
  "challenge.oneSlowService.hint1": "Reviews never fails. What are the page's threads doing while it's slow?",
  "challenge.oneSlowService.hint2": "How long is a review worth waiting for? It normally takes 0.2 seconds.",
  "challenge.oneSlowService.hint3":
    "Select the connection to Reviews and open Simulation. Give it a Timeout, and a Fallback so the page still answers without reviews.",
  "challenge.oneSlowService.lesson":
    "A slow service is worse than a dead one: every caller waits, and waiting takes up the threads everyone else needs. A limit on the wait frees them, and an answer without the missing part keeps the page useful.",
  "challenge.everyoneAsksAgain.title": "Everyone asks again",
  "challenge.everyoneAsksAgain.problem":
    "400 readers a second open the same page, and a cache answers them. A new release makes the cached page out of date, and everyone's request goes to the News API at once.",
  "challenge.everyoneAsksAgain.queue": "Fewer than 10 requests ever wait at News API",
  "challenge.everyoneAsksAgain.queueWhy":
    "At the worst moment, {count, plural, one {# request} other {# requests}} waited.",
  "challenge.everyoneAsksAgain.asked": "News API is asked no more than 30 times in the whole run",
  "challenge.everyoneAsksAgain.askedWhy": "It was asked {count, plural, one {# time} other {# times}}.",
  "challenge.everyoneAsksAgain.answered": "Every reader gets the real page",
  "challenge.everyoneAsksAgain.answeredWhy": "{count, plural, one {# reader} other {# readers}} didn't.",
  "challenge.everyoneAsksAgain.servedWhy":
    "{count, plural, =0 {No reader} one {Only # reader of 10,000} other {Only # readers of 10,000}} got a page by the end.",
  "challenge.everyoneAsksAgain.hint1": "How many copies of the same page does the cache ask for when it's out of date?",
  "challenge.everyoneAsksAgain.hint2": "Is a page that's a tenth of a second old worse than no page?",
  "challenge.everyoneAsksAgain.hint3":
    "Select Page cache and, under Cache rules, open Everything else. Look for what happens when an item expires, and for one fetch per item.",
  "challenge.everyoneAsksAgain.lesson":
    "Until the first answer is back, every reader misses the cache, so a busy page sends a crowd to the service behind it. Let one request fetch the page while the others wait for it, or give them the old copy meanwhile. A longer lifetime only makes it happen less often.",
  "challenge.outageThatStays.title": "The outage that stays",
  "challenge.outageThatStays.problem":
    "Payments was slow for 3 seconds. It's been fine ever since, but checkouts still fail and nobody knows why.",
  "challenge.outageThatStays.back": "Checkouts work again by the end of the run",
  "challenge.outageThatStays.backWhy":
    "At the end, {count, plural, =0 {no checkout succeeded} one {# checkout a second succeeded} other {# checkouts a second succeeded}}, of 100.",
  "challenge.outageThatStays.lineWhy":
    "At the end, {count, plural, one {# request was} other {# requests were}} still waiting somewhere.",
  "challenge.outageThatStays.fast": "95% of successful checkouts take less than 2 seconds",
  "challenge.outageThatStays.fastWhy": "At the worst moment it was {seconds, number} seconds.",
  "challenge.outageThatStays.paid": "Nobody checks out without paying",
  "challenge.outageThatStays.paidWhy": "{count, plural, one {# order} other {# orders}} went through unpaid.",
  "challenge.outageThatStays.unasked":
    "Checkout no longer waits for an answer from Payments, so orders go through unpaid.",
  "challenge.outageThatStays.hint1": "100 shoppers a second check out. How many requests a second reach Payments?",
  "challenge.outageThatStays.hint2":
    "A request that timed out still waits at Payments. Payments answers it later, when nobody is listening.",
  "challenge.outageThatStays.hint3":
    "Send fewer repeats, or let Payments refuse work it can't do in time. The connection to Payments and Payments itself both have settings for that, under Simulation.",
  "challenge.outageThatStays.lesson":
    "Retries turned a short slowdown into three times the load, and that load kept Payments too busy to recover. Limit how much a caller may repeat, stop calling for a while when most calls fail, or refuse early. Then the system recovers by itself.",
  // On call (src/challenges/incidents): a second group of challenges. A system runs and something in it is wrong; the
  // person looks at its numbers and says which component or connection is the cause. No text that's shown before the
  // answer may name the cause or hint at it more than the English does: titles and problems say what users notice.
  "challenge.onCall.section": "On call",
  "challenge.onCall.sectionIntro":
    "The system runs, and something in it is wrong. Nobody tells you what: find the cause.",
  "challenge.onCall.chip": "On call",
  "challenge.onCall.fold": "Fold the problem",
  "challenge.onCall.unfold": "Unfold the problem",
  // The button that folds the panel away. Short: a phone shows it in full.
  "challenge.onCall.panel": "Problem",
  "challenge.onCall.canvas": "The running system",
  "challenge.onCall.look": "Look at",
  "challenge.onCall.lookHint": "Click it in the diagram, or choose it here.",
  "challenge.onCall.choose": "Choose one…",
  "challenge.onCall.components": "Components",
  "challenge.onCall.connections": "Connections",
  // Names the list of measurements for a screen reader.
  "challenge.onCall.numbers": "Its numbers now",
  // Measurements at the component or connection someone looks at: a short label, then a number.
  "challenge.onCall.handled": "Handled per second",
  "challenge.onCall.answered": "Answers received per second",
  "challenge.onCall.busy": "Requests in hand",
  // How many requests are in hand, and how many there's room for.
  "challenge.onCall.of": "{count} of {max}",
  "challenge.onCall.waiting": "Waiting for {name}",
  "challenge.onCall.line": "In line, not started",
  "challenge.onCall.out": "Waiting for an answer",
  "challenge.onCall.across": "Got across in the last 10 seconds",
  "challenge.onCall.failed": "Failed in the last 10 seconds",
  "challenge.onCall.time": "95% answered within",
  "challenge.onCall.trouble": "What's wrong with it?",
  // The three answers. "It" is the component or connection the person chose.
  "challenge.onCall.slow": "It works, but too slowly",
  "challenge.onCall.errors": "It answers with errors",
  "challenge.onCall.cut": "Nothing gets through it",
  "challenge.onCall.answer": "This is the cause",
  "challenge.onCall.missingPlace":
    "First choose what you think is the cause: click it in the diagram, or use the list.",
  "challenge.onCall.missingTrouble": "Say what's wrong with {name}, too.",
  "challenge.onCall.wrong": "{name} isn't the cause.",
  "challenge.onCall.found": "You found it",
  "challenge.onCall.shown": "What it was",
  // {name} is a component or a connection ("Shop → Search").
  "challenge.onCall.cause": "The cause: {name}.",
  "challenge.onCall.opened":
    "You looked at {count, plural, one {# component or connection} other {# components and connections}}.",
  "challenge.onCall.show": "Show me what happened",
  "challenge.onCall.watch": "Watch it go wrong",
  "challenge.onCall.watching": "This is from just before it went wrong. The mark on the diagram shows the cause.",
  "challenge.onCall.next": "Next incident",
  "challenge.onCall.allFound": "You've found every cause.",
  "challenge.onCall.sandbox": "How far you got is kept in this browser.",
  // Practise an outage: the same on the person's own diagram, with a fault the app picks. None of these may say which.
  "challenge.own.checking":
    "Looking for an outage you can work out from the numbers… In a large diagram that can take a minute.",
  "challenge.own.none":
    "No outage in this diagram harms a caller and can be told for certain from the numbers on screen. So there's nothing to practise here.",
  "challenge.own.noTraffic":
    "Nothing sends traffic in this diagram, so an outage would change nothing. Give a source a rate, then try again.",
  "challenge.own.failed": "Couldn't play every outage of this diagram, so none can be picked.",
  "challenge.own.problem":
    "Something in this copy of your diagram is wrong: a component is down or five times slower, or a connection is cut. Find out which.",
  // Beside each number, what it is when nothing is wrong: "usually 2/s".
  "challenge.own.usual": "usually {value}",
  "challenge.own.almost": "The right place, but something else is wrong with it",
  "challenge.own.changed": "What changed",
  "challenge.own.changedNote": "Without the outage → with it, {seconds} seconds after it began.",
  "challenge.own.more": "{count, plural, one {and # more} other {and # more}}",
  "challenge.own.another": "Try another one",
  "challenge.own.kept": "Your diagram stays as it is. Nothing here is saved or shared.",
  "challenge.slowPages.title": "Slow pages",
  "challenge.slowPages.problem":
    "Pages take more than a second to open. They were quick this morning, and no more visitors come than usual.",
  "challenge.slowPages.clueVisitors": "They only see slow pages. Follow their requests inwards.",
  "challenge.slowPages.clueShop": "It has many requests in hand, but it isn't working on them: it waits. Who for?",
  "challenge.slowPages.clueCatalogue": "Its requests wait too. Follow what they wait for.",
  "challenge.slowPages.clueLines": "Requests do get across this connection. Look at who has them now.",
  "challenge.slowPages.clueOthers":
    "{name} keeps up: it only has a few requests in hand at a time. Another component has many more.",
  "challenge.slowPages.nearly":
    "Right, it's Stock. But every request does get a proper answer in the end. So what's wrong with the answers?",
  "challenge.slowPages.hint1": "Start at Visitors and go inwards. Which components have many requests in hand?",
  "challenge.slowPages.hint2": "A component with many requests may only be waiting. Open it and see who it waits for.",
  "challenge.slowPages.hint3": "Look for the component that has many requests in hand and waits for nobody.",
  "challenge.slowPages.lesson":
    "Stock took ten times longer than usual. Shop and Catalogue had as many requests in hand as Stock, but they only waited: Shop for Catalogue, and Catalogue for Stock. Follow who waits for whom, until you reach the one that waits for nobody.",
  "challenge.failingCheckouts.title": "Failing checkouts",
  "challenge.failingCheckouts.problem":
    "One checkout in five ends with an error. The others go through as quickly as always.",
  "challenge.failingCheckouts.clueShoppers": "They only see the errors. Follow them inwards.",
  "challenge.failingCheckouts.clueCheckout":
    "It fails, but does it begin there? Payments, which it asks, fails just as often.",
  "challenge.failingCheckouts.cluePayments":
    "It fails as often as something it asks, so it only passes the errors on. Who does it ask?",
  "challenge.failingCheckouts.clueLines":
    "Requests get across, and every answer comes back, the errors too. Who gives those answers?",
  "challenge.failingCheckouts.clueOthers": "{name} hasn't failed once. Look at the ones that have.",
  "challenge.failingCheckouts.nearly":
    "Right, it's Fraud check. But it isn't slow, and requests do reach it. What comes back?",
  "challenge.failingCheckouts.hint1": "Which components have failed requests, and which have none?",
  "challenge.failingCheckouts.hint2":
    "When a component asks another one and gets an error, it fails too. So errors travel back towards the shoppers.",
  "challenge.failingCheckouts.hint3": "Look for the component that fails while everything it asks works.",
  "challenge.failingCheckouts.lesson":
    "A new version of Fraud check failed one request in five. Payments and Checkout passed the errors on, so all three failed equally often. Errors travel back to whoever asked. They begin at the component that fails while everything it asks works.",
  "challenge.stuckBookings.title": "Stuck bookings",
  "challenge.stuckBookings.problem":
    "Guests can't book a room: the page keeps loading and never finishes. At the front desk, booking a room works as always.",
  "challenge.stuckBookings.clueGuests": "They only wait. Follow their requests inwards.",
  "challenge.stuckBookings.clueBooking":
    "It looks worst, but all its requests in hand wait for Rooms. Is Rooms working on them?",
  "challenge.stuckBookings.clueRooms":
    "It answers Back office without trouble, and has room for many more requests. Do the ones from Booking reach it?",
  "challenge.stuckBookings.cluePrices":
    "It has nothing to do, because nobody asks it any more. Who stopped asking, and why?",
  "challenge.stuckBookings.clueGuestsLine":
    "Requests get across this one: they stand in line at Booking. What happens to them after that?",
  "challenge.stuckBookings.clueLines":
    "Nothing is stuck on this connection. Look for one where requests leave and no answer comes back.",
  "challenge.stuckBookings.clueOthers": "{name} does its work. Find out who is stuck, and what for.",
  "challenge.stuckBookings.nearly": "Right, it's this connection. But look at how many requests got across it.",
  "challenge.stuckBookings.hint1": "Guests are stuck and the front desk isn't. Where do their two ways differ?",
  "challenge.stuckBookings.hint2":
    "Open Booking and see who it waits for. Then open that component. Does it have much to do?",
  "challenge.stuckBookings.hint3":
    "One side waits for answers, and the other has almost nothing to do. What's between them?",
  "challenge.stuckBookings.lesson":
    "Nothing got from Booking to Rooms any more. Booking waits without a time limit, so all 40 of its threads ended up waiting, and the line behind them kept growing. That made Booking look worst, while Rooms had little to do. When one side waits and the other is idle, look at what's between them.",
  // File ▸ Versions ▸ Version history…: earlier versions of the open diagram, kept in this browser. "Version" is always
  // an earlier state of the person's own diagram, never of the app.
  // The one sentence that explains when versions are kept.
  "versions.rule":
    "A version is kept when you come back to a diagram after a break, every 15 minutes while you work, and before AI, a large deletion or a restore changes it.",
  "versions.onDevice": "Kept in this browser only.",
  "versions.namePlaceholder": "Name (optional)",
  "versions.nameLabel": "Name of the version",
  "versions.save": "Save version",
  // Below the button that saves the diagram as it is now.
  "versions.saveHint": "Versions you save or name stay until you delete them. The others are thinned out over time.",
  "versions.saved": "Version saved.",
  "versions.nothingToSave": "There's nothing to save yet: the diagram is empty.",
  "versions.full": "There's no room for another saved version. Delete one first.",
  "versions.failed": "That didn't work. The diagram itself is safe. Try again.",
  "versions.empty": "No earlier versions yet. The first is kept as soon as you change this diagram.",
  "versions.unavailable":
    "This browser doesn't allow storage for earlier versions, in a private window for instance. The diagram itself is saved as usual.",
  // Why this diagram has no version history.
  "versions.nonePrivate": "Private diagrams keep no earlier versions, so nothing you removed stays behind.",
  "versions.noneBlank": "This diagram is still blank. Its history starts when you add something.",
  "versions.noneShared":
    "This diagram came from a link, so it has no history here. Choose Save a copy to make it yours. Its history starts then.",
  "versions.noneExample":
    "This is an example. Its history starts with your first change, which makes it your own copy.",
  // In a room somebody else shares.
  "versions.noneViewing":
    "You can only view this room, so no earlier versions are kept on this device while you're connected.",
  "versions.noneElsewhere": "Only the diagrams in Your diagrams have a version history.",
  // A version's date: {day} is "Today", "Yesterday" or a date like "Mon, 21 Dec".
  "versions.when": "{day}, {time}",
  // Why a version was kept, below its date.
  "versions.causeOpened": "As it was opened",
  "versions.causeBreak": "Before you came back to it",
  "versions.causeWork": "While you worked",
  "versions.causeAi": "Before an AI change",
  "versions.causeDeletion": "Before a large deletion",
  "versions.causeRestore": "Before a restore",
  "versions.causeTab": "From another tab",
  "versions.causeCleared": "Before saved edits were cleared",
  "versions.causeSaved": "Saved by you",
  // How the diagram now differs from that version; {changes} is a list such as "3 added, 1 changed".
  "versions.since": "Since then: {changes}",
  "versions.same": "Same as now",
  "versions.unreadable": "This version can't be read. A newer Live Diagrams may have made it, or it's damaged.",
  "versions.giveName": "Name this version",
  "versions.changeName": "Rename",
  // For a screen reader; {version} is its name or its date.
  "versions.nameOne": "Name {version}",
  "versions.renameOne": "Rename {version}",
  "versions.deleteOne": "Delete {version}",
  "versions.delete": "Delete",
  "versions.deleteAll": "Delete all",
  "versions.deleted": "{count, plural, one {Version deleted.} other {# versions deleted.}}",
  "versions.undo": "Undo",
  "versions.older": "{count, plural, other {Show older (#)}}",
  // The older side of the comparison: {title} is the diagram's title then.
  "versions.versionFrom": "{title} ({when})",
  "versions.all": "All versions",
  "versions.openCopy": "Open as a copy",
  "versions.restore": "Restore this version",
  // {version} is its name or its date.
  "versions.restored": "Restored: {version}. What you had is kept as a version.",
  "versions.copied": "Opened as “{title}”.",
  "versions.refused": "Nothing was changed: this room doesn't take the restore. You can open the version as a copy.",
  "versions.noRoom":
    "This device is out of space, so earlier versions aren't kept for now. The diagram itself is saved.",
  "versions.removedPrivate":
    "{count, plural, one {Its earlier version was removed} other {Its # earlier versions were removed}}: private diagrams keep none. Making it not private again before you close this page brings them back.",

  // File ▸ Export as ▸ Load test with k6…: a saved simulation becomes a script that sends the same traffic to the real
  // system, and the results of that test are compared with the simulation. k6 is the load testing tool that runs the
  // script. "Planned" is what the simulation showed, "measured" is what the test found: neither is called right or wrong.
  // Several of these lines are also written into the script as comments. {from}, {to}, {node}, {source} and {target} are
  // names of components.
  "loadTest.title": "Load test with k6",
  "loadTest.subtitle": "Send a simulation's traffic to the real system, then compare",
  "loadTest.simulation": "Simulation",
  // The two parts of the dialog.
  "loadTest.view": "What to show",
  "loadTest.viewScript": "The script",
  "loadTest.viewResults": "The results",
  // {time} is a duration, {rate} is like "40/s".
  "loadTest.size": "{count, plural, one {One request} other {# requests}} in {time}, at most {rate}.",
  "loadTest.permission": "Only test systems you own or have permission to test.",
  "loadTest.noSimulations":
    "This diagram has no saved simulation yet. Go live, open Simulations and save one: its traffic becomes the test.",
  "loadTest.nothing": "There's nothing to export from this simulation.",
  "loadTest.nothingHelp":
    "k6 sends requests from outside. A script needs traffic that starts at a client, such as a browser or an app, and goes over a request (a solid line) to a service. For messages, use the test tools of your broker.",
  "loadTest.included": "What it sends",
  // One stream of traffic: from a client to a service.
  "loadTest.flow": "{from} → {to}: {count, plural, one {one request} other {# requests}}, at most {rate}",
  "loadTest.checked": "What it checks",
  "loadTest.toCheck": "Check before you run it",
  "loadTest.leftOut": "Not in the script",
  "loadTest.howToRun": "How to run it",
  // {file} is a file name.
  "loadTest.runHelp":
    "Save the script, install k6 and run this with your own address. k6 then writes {file}: open it here under The results.",
  "loadTest.preview": "Preview of the script",
  "loadTest.copy": "Copy the script",
  "loadTest.save": "Save the script",
  "loadTest.copied": "Script copied",
  "loadTest.copyFailed": "The browser blocked the clipboard. Use Save the script.",
  "loadTest.saved": "Saved {name}",
  // An item in a list: the name of an expectation, and why it isn't checked.
  "loadTest.pair": "{name}: {value}",

  // What the script can't do, or needs. Each is a sentence of its own.
  "loadTest.note.startsInside":
    "Traffic that starts at {node}. That's inside the system, and this test comes from outside.",
  "loadTest.note.noConnection": "Traffic from {node}, which isn't connected to anything.",
  "loadTest.note.message":
    "{from} → {to}: these are messages. If {from} waits for an answer, change the connection to a request.",
  "loadTest.note.store": "{from} → {to}: a database has its own protocol, not HTTP.",
  "loadTest.note.denied": "{from} → {to}: a rule blocks this connection.",
  "loadTest.note.retries": "{from} → {to}: the client's own retries. The script sends each request once.",
  // {what} is something that happens in the simulation, such as "Payments goes down".
  "loadTest.note.step": "After {time}: {what}. k6 can't do that to the real system.",
  "loadTest.step.down": "{node} goes down",
  "loadTest.step.up": "{node} comes back",
  "loadTest.step.paused": "{node} is paused",
  "loadTest.step.props": "the settings of {node} change",
  "loadTest.note.request":
    "{from} → {to}: a request whose method or path isn't valid, leaves the given address or has a secret in it.",
  // {name} is the name of a header or a query value.
  "loadTest.note.field": "{from} → {to}: “{name}”. The script can't send it as the diagram has it.",
  "loadTest.note.tooFew": "{from} → {to}: less than one request in all this time.",
  "loadTest.note.tooMany": "{from} → {to}: far more requests than one computer can send.",
  "loadTest.note.unreadable": "Something in this simulation or its diagram can't be read.",
  "loadTest.note.noAddress": "{to}: the diagram doesn't say what is asked of it, so the script asks for /.",
  // A parameter in the address of a request, such as the id in /orders/id.
  "loadTest.note.parameter":
    "{count, plural, one {A path has a parameter. The script uses 1: put in a value that exists.} other {# paths have a parameter. The script uses 1: put in values that exist.}}",
  "loadTest.note.body":
    "{count, plural, one {A request sends an empty body. Fill in what your API expects.} other {# requests send an empty body. Fill in what your API expects.}}",
  "loadTest.note.host": "{to}: the diagram names the host {host}. The script goes to the address you give it instead.",
  "loadTest.note.outside": "{to} looks like somebody else's service. Ask them first, or use their test environment.",
  "loadTest.note.highRate":
    "{rate} is a lot for one computer. If k6 reports dropped iterations, the test didn't reach it.",
  "loadTest.note.manyUsers":
    "At this rate many requests are on their way at once. The script reserves 2,000 virtual users for each stream: raise that if k6 runs out.",
  "loadTest.note.burst": "k6 can't send a burst all at once. The script spreads it over a tenth of a second.",
  // Why a client can't check an expectation. Each comes after the expectation's name and a colon.
  "loadTest.unseen.inside": "only visible inside the system",
  "loadTest.unseen.others": "other components call it too",
  "loadTest.unseen.partly": "part of this traffic isn't in the script",
  "loadTest.unseen.unclear": "what it asks for can't be read",
  "loadTest.unseen.notSent": "none of this traffic goes there directly",
  "loadTest.unseen.moment": "it's about single moments, and k6 looks at the whole test",
  "loadTest.unseen.changing": "the rate changes during the test",
  "loadTest.unseen.file": "not in this results file",

  // Comments in the script.
  "loadTest.script.about": "Load test for “{diagram}”, from the simulation “{simulation}”. Made with Live Diagrams.",
  "loadTest.script.run": "Run it with k6 1.0 or later:",
  // {name} is the name of an environment variable.
  "loadTest.script.address": "{name}: the address of {target}",
  "loadTest.script.token": "Add -e {name}=... if {target} needs a token (sent as Authorization: Bearer).",
  "loadTest.script.after":
    "Afterwards, open {file} in Live Diagrams (File, Export as, Load test with k6) to compare it with the simulation.",
  "loadTest.script.check": "Check before you run it:",
  "loadTest.script.leftOut": "Not in this script:",
  "loadTest.script.unseen": "Expectations k6 can't check from outside:",
  "loadTest.script.targets": "Where the requests go. The script has no addresses or secrets of its own.",
  "loadTest.script.requests": "What each request asks for.",
  "loadTest.script.body": "The diagram has no sample data: fill in what your API expects.",
  "loadTest.script.shares": "Which requests each scenario sends, and in what proportions.",
  "loadTest.script.redirects": "Redirects aren't followed, so the test never leaves the addresses above.",
  "loadTest.script.scenarios": "The simulation's traffic. Requests start on time, however slow the answers are.",
  "loadTest.script.scenario": "{from} → {to}, {count, plural, one {one request} other {# requests}}",
  // {name} is what a person called this traffic.
  "loadTest.script.scenarioNamed": "{name}: {from} → {to}, {count, plural, one {one request} other {# requests}}",
  "loadTest.script.users": "Raise this if k6 reports dropped iterations.",
  "loadTest.script.expectations":
    "The simulation's expectations. k6 checks them over the whole test; its times include the network.",
  // {rate} is a number of requests a second.
  "loadTest.script.rate": "{expectation} ({rate} a second for {time})",
  "loadTest.script.counters":
    "How each request ended. refused: 429 or 503. not_accepted: any other 4xx. lost: all but answered.",
  "loadTest.script.parts": "k6 reports a part of the test only if a threshold names it. These always pass.",
  "loadTest.script.pick": "Picks requests in their proportions, evenly mixed and the same in every run.",
  "loadTest.script.summary": "Writes the results file, and a short summary on the screen.",

  // The results of a test.
  "loadTest.choose": "Choose a results file",
  "loadTest.another": "Choose another file…",
  "loadTest.dropHint": "Or drop it here. It's the file k6 wrote when the script finished: {file}",
  "loadTest.otherFiles":
    "Results of your own k6 script work too, from handleSummary or --summary-export. They have totals only, so nothing is said about each request.",
  "loadTest.onDevice": "The file is read on this device and isn't kept.",
  "loadTest.reading": "Reading the file…",
  "loadTest.problem.tooBig": "This file is larger than {size}. A summary from k6 is much smaller.",
  "loadTest.problem.unreadable": "The browser couldn't read this file.",
  "loadTest.problem.notJson": "This isn't a results file: it isn't JSON.",
  "loadTest.problem.stream":
    "This is k6's list of every single measurement. Open the summary instead: the file the script wrote at the end.",
  "loadTest.problem.notK6": "This JSON file isn't a summary from k6.",
  "loadTest.problem.noRequests": "This k6 summary has no requests in it. Did the test start?",
  "loadTest.otherSimulation": "These results belong to the simulation “{title}”, which isn't in this diagram.",
  "loadTest.anotherSimulation": "These results belong to the simulation “{title}”. Choose it above to compare them.",
  "loadTest.otherDiagram":
    "These results are from another diagram, or from before this one changed a lot: its clients or components aren't the ones tested.",
  // Followed by loadTest.noSimulations.
  "loadTest.nothingToCompare": "There's nothing to compare these results with.",
  "loadTest.changed":
    "The simulation or the diagram changed since this script was made. The planned numbers are today's.",
  "loadTest.unknownFile": "This file doesn't say which simulation it belongs to. Make sure the right one is chosen.",
  "loadTest.totalsOnly":
    "This file only has totals, and this simulation has several clients, so the numbers can't be told apart. Use the script from here.",
  "loadTest.playing": "Playing the simulation to compare with…",
  "loadTest.playFailed": "The simulation couldn't be played, so there's nothing to compare with.",
  "loadTest.tryAgain": "Try again",
  // A checkbox. The simulation breaks something at set times; normally that is left out of the comparison.
  "loadTest.faultsToo": "The simulation's faults happened in the test too",
  "loadTest.planned": "Planned",
  "loadTest.measured": "Measured",
  "loadTest.difference": "Difference",
  "loadTest.measure": "Measurement",
  "loadTest.rate": "Requests a second",
  "loadTest.p50": "Half answered within",
  "loadTest.p95": "95% answered within",
  "loadTest.errors": "Without a proper answer",
  "loadTest.same": "About the same",
  // {points} is a signed number, like "+3.5": a share rose from 1% to 4.5%.
  "loadTest.points": "{points} points",
  "loadTest.byRequest": "Each request",
  "loadTest.request": "Request",
  "loadTest.expectations": "Expectations",
  "loadTest.expectation": "Expectation",
  "loadTest.passed": "Passed",
  "loadTest.missed": "Missed",
  // {result} is "Passed" or "Missed", {value} what was measured.
  "loadTest.resultValue": "{result} ({value})",
  "loadTest.notDecided": "Not decided",
  "loadTest.explains": "What usually explains this",
  // For a screen reader, when the comparison is ready. Each number counts expectations.
  "loadTest.ready":
    "The comparison is ready. {total, plural, =0 {There are no expectations a client can check.} one {The test met {passed, number} of 1 expectation.} other {The test met {passed, number} of # expectations.}}",

  // Each is a full sentence or two: what differs, then what usually explains it. They never judge who is right.
  "loadTest.finding.cutShort":
    "The test ran for {ran}, and the simulation's traffic takes {planned}. Compare the rates and counts with that in mind.",
  "loadTest.finding.notSent":
    "{count, plural, one {k6 couldn't send one request} other {k6 couldn't send # requests}} because it had no virtual user free. Answers took longer than expected, or this computer couldn't keep up. Raise preAllocatedVUs or use a stronger computer.",
  "loadTest.finding.fewer": "{source} sent fewer requests than planned. Usually the test was changed or stopped early.",
  "loadTest.finding.slower":
    "{source} waited longer than planned. Usually the diagram's processing times are too short, or it leaves out something slow: the network, a cold cache, a database shared with others.",
  "loadTest.finding.tail":
    "{source}: most answers took as long as planned, but the slowest took much longer. Usually something waits when it's busy: a connection pool, a lock, too few workers, or garbage collection.",
  "loadTest.finding.faster":
    "{source} waited less than planned. Usually the diagram's processing times are too long, or the test asked for the same few things and a cache answered.",
  "loadTest.finding.quickErrors":
    "{source} waited less than planned, but many answers were errors, and errors are often quick. Don't read these times as faster work.",
  "loadTest.finding.moreErrors": "{source} got more errors than planned. The logs of what it called usually say why.",
  "loadTest.finding.fewerErrors":
    "{source} got fewer errors than planned. The real system may take more than the diagram says, or the test didn't reach the part that fails.",
  "loadTest.finding.notAccepted":
    "{count, plural, one {One request wasn't accepted} other {# requests weren't accepted}} (4xx). Usually the script's sample values or the token aren't real: check paths, bodies and AUTH_TOKEN first.",
  "loadTest.finding.refused":
    "{count, plural, one {One request was refused} other {# requests were refused}} (429 or 503). Usually a rate limit or an overloaded service: compare it with the limits in the diagram.",
  "loadTest.finding.failed":
    "{count, plural, one {One request failed} other {# requests failed}}: a server error, or no connection. Usually something behind the service is down or full, or the address is wrong.",
  "loadTest.finding.timedOut":
    "{count, plural, one {One request got no answer in time.} other {# requests got no answer in time.}} Usually something is saturated, or the client's deadline is shorter than the work.",
  "loadTest.finding.fewAnswers":
    "{source} got fewer than 50 answers. The slowest 5% is then only a request or two: run the test longer before you trust it.",
  "loadTest.finding.partly":
    "{source} also calls something that isn't in the script. The planned times and errors would include it, so they aren't compared.",
  // "Planning model" is the heading in the diagram's settings: use the words of planning.model.
  "loadTest.finding.noTimes":
    "This diagram has an older planning model, which doesn't record how long clients wait. That's why there are no planned times. Upgrade it under Planning model in the diagram's settings, then compare again.",
  "loadTest.finding.same": "Planned and measured are about the same.",

  // Taking measured values over into the diagram.
  "loadTest.adopt": "Use what was measured",
  "loadTest.adoptHelp":
    "Nothing in the diagram is behind these components, so the time a client waited was theirs. It includes the network between k6 and the system.",
  // Under a component's name: a setting and its values. {from} and {to} are like "50 ms".
  "loadTest.change": "{setting}: {from} → {to}",
  "loadTest.changeNew": "{setting}: {to}",
  "loadTest.latency": "Processing time",
  "loadTest.jitter": "Variation",
  "loadTest.failureRate": "Failure rate",
  "loadTest.adoptApply": "{count, plural, one {Change this setting} other {Change these # settings}}",
  "loadTest.adopted":
    "{count, plural, one {Changed a setting. Undo brings the old one back.} other {Changed # settings. Undo brings the old ones back.}}",
  // {names} is a list of components.
  "loadTest.notAdopted.behind":
    "{names}: other components do part of the work, and from outside nobody can tell which one takes the time. Export traces from your tracing tool and open them with File ▸ Open: they show it.",
  "loadTest.notAdopted.settings":
    "{names}: its times are set in another way than one processing time, so nothing is offered here.",
  "loadTest.notAdopted.few": "{names}: fewer than 50 answers are too few to change a setting.",
  "loadTest.notAdopted.waits":
    "{names}: requests may have waited there, or many failed, so these times aren't its processing time. Test again at a lower rate.",
  "loadTest.notAdopted.mixed": "{names}: the test's times are mixed with those of other components.",
  "loadTest.notAdopted.changed":
    "{names}: the diagram or the simulation changed since this test. Save the script again and repeat the test.",
  "loadTest.notAdopted.file": "{names}: this file doesn't say how long it took, or its numbers don't add up.",
  // Patterns: ready-made pieces of architecture, a few connected components, added from the stencil list and the command
  // palette. "Pattern" is the word everywhere, never "template" or "blueprint".
  "pattern.patterns": "Patterns",
  // The command palette's group of them.
  "pattern.add": "Add pattern",
  // In the command palette, at the end of a pattern's line ("Add Cache-aside"): where it goes. "into": between the two
  // ends of the selected connection. "to": to the connection, which stays, or to the selected component {name}, which
  // then does what the pattern is about. The rest: only its settings change; it has them; it can't be connected there.
  "pattern.hint.into": "into the connection",
  "pattern.hint.onto": "to the connection",
  "pattern.hint.to": "to {name}",
  "pattern.hint.settings": "as settings of the connection",
  "pattern.hint.there": "the connection has it",
  "pattern.hint.alone": "by itself",
  "pattern.hint.model": "needs a newer model",
  // The same in the stencil drawer, a line of its own under the pattern. {name} is the selected component.
  "pattern.note.into": "A click puts it into the connection.",
  "pattern.note.onto": "A click adds it to the connection.",
  "pattern.note.to": "A click adds it to {name} itself.",
  "pattern.note.settings": "A click adds it to the connection, as settings.",
  "pattern.note.there": "The connection has it already.",
  "pattern.note.alone": "It can't be connected there: a click adds it by itself.",
  "pattern.note.model": "Needs a newer simulation model.",
  "pattern.loading": "Loading patterns…",
  // {pattern} is one of the titles below. It is connected to what was there: {name}, {from} and {to} are components of
  // the person's diagram.
  "pattern.added": "Added: {pattern}.",
  "pattern.addedAfter": "Added after {name}: {pattern}.",
  "pattern.addedBetween": "Added between {from} and {to}: {pattern}.",
  // {name} does what the pattern is about: it keeps the cache, or writes to the outbox.
  "pattern.addedTo": "Added to {name}: {pattern}.",
  // The connection stays, with the pattern's parts beside it.
  "pattern.addedOnto": "Added to the connection from {from} to {to}: {pattern}.",
  // Nothing was drawn: the connection got settings.
  "pattern.stopsCalling": "{from} now stops calling {to} while it's down: {pattern}.",
  "pattern.thereAlready": "Nothing to add: the connection from {from} to {to} has it already ({pattern}).",
  // It was dropped on a connection, or a component, that it can't be connected to.
  "pattern.beside": "Added by itself: {pattern}. It can't be connected there.",
  // The diagram uses an older version of the app's simulation rules; the button opens where they are updated.
  "pattern.modelNeeded": "{pattern} needs a newer simulation model than this diagram uses.",
  "pattern.seeModel": "See the model",
  // Each pattern has a title and "words": what people may type to find it, above all the problem it solves. Search only,
  // never shown. Translate what people in your language would type, separated by commas, and add your own.
  "pattern.loadLevelling.title": "Queue in front of a slow service",
  "pattern.loadLevelling.words":
    "peak, spike, burst, slow dependency, overloaded, buffer, load leveling, smooth traffic",
  "pattern.deadLetterQueue.title": "Dead letters with a way back",
  "pattern.deadLetterQueue.words": "DLQ, lost messages, poison message, failed messages, retry, replay, redrive",
  "pattern.outbox.title": "Transactional outbox",
  "pattern.outbox.words": "lost messages, lost events, dual write, broker down, reliable events, change data capture",
  "pattern.publishSubscribe.title": "Publish and subscribe, a queue each",
  "pattern.publishSubscribe.words": "pub/sub, fan-out, broadcast, subscribers, one slow consumer, independent readers",
  "pattern.saga.title": "Saga that can undo its steps",
  "pattern.saga.words": "compensation, distributed transaction, rollback, refund, undo, long-running process",
  "pattern.cacheAside.title": "Cache-aside",
  "pattern.cacheAside.words": "slow database, repeated reads, too many reads, speed up, lazy loading",
  "pattern.circuitBreaker.title": "Circuit breaker with a fallback",
  "pattern.circuitBreaker.words":
    "slow dependency, service down, outage, cascading failure, timeout, graceful degradation, resilience",
  "pattern.rateLimiter.title": "Rate limiter before a slow service",
  "pattern.rateLimiter.words": "throttling, quota, too many requests, 429, overload, protect, slow dependency, abuse",
  "pattern.autoscaledWorkers.title": "Workers that share a queue and scale",
  "pattern.autoscaledWorkers.words":
    "competing consumers, autoscaling, backlog, queue grows, too slow, parallel, throughput",
  "pattern.cqrs.title": "Separate read model (CQRS)",
  "pattern.cqrs.words": "slow queries, reporting, reads and writes, projection, materialized view, event sourcing",
  "pattern.strangler.title": "Strangler: replace a system bit by bit",
  "pattern.strangler.words": "legacy, migration, monolith, modernize, gradual rollout, canary, rewrite",
  "pattern.failover.title": "Failover behind a load balancer",
  "pattern.failover.words": "high availability, redundancy, server down, outage, health check, single point of failure",
  // What a pattern is for, what it costs, and something to do with it in Live. Names such as Shoppers, Slow provider and
  // Order events are components the pattern adds. They are English in every language: leave them as they are.
  "patternAbout.cost": "What it costs",
  "patternAbout.try": "Try it",
  // {source} is a website, a book or authors with a year.
  "patternAbout.source": "Read more: {source}",
  "patternAbout.loadLevelling.what":
    "A queue takes the work at any speed, and a worker passes it on as fast as the slow service can take it.",
  "patternAbout.loadLevelling.cost":
    "The caller hears that its order was taken, not how it ended. Don't use it when someone waits for the result.",
  "patternAbout.loadLevelling.try":
    "In Live, set Shoppers to 30 a second for a while: orders wait in the queue, and Slow provider never gets more than two at a time.",
  "patternAbout.deadLetterQueue.what":
    "A message that keeps failing is set aside, so it doesn't get lost or hold up the others, and is tried again later.",
  "patternAbout.deadLetterQueue.cost":
    "Somebody has to look at what was set aside. A message that can never succeed goes round and round, and the order isn't kept.",
  "patternAbout.deadLetterQueue.try":
    "In Live, take down Mail provider for ten seconds: after three tries each, emails are set aside, and all are sent in the end.",
  "patternAbout.outbox.what":
    "Saves an order and the news about it in one step, so the news isn't lost when the broker is down.",
  "patternAbout.outbox.cost":
    "One more table, and a relay to run. Events can come a little later, or twice, so whoever reads them has to cope with repeats.",
  "patternAbout.outbox.try":
    "In Live, take down Order events for a while: orders go on, and Billing gets every event later.",
  "patternAbout.publishSubscribe.what":
    "Everyone interested gets a copy in a queue of their own, so one slow or broken reader doesn't hold up the others.",
  "patternAbout.publishSubscribe.cost":
    "The sender doesn't know who has handled what, and each new reader brings one more queue to watch.",
  "patternAbout.publishSubscribe.try":
    "In Live, take down Emails: Billing notices nothing, and Emails catches up later.",
  "patternAbout.saga.what":
    "An order goes through several services, each with its own data. When a later step fails, the earlier ones are undone.",
  "patternAbout.saga.cost":
    "For a while the money is taken and nothing is reserved, and every step needs its own way back. In one database, a transaction is simpler.",
  "patternAbout.saga.try": "In Live, compare Shipping and Refunds: together they handle every paid order.",
  "patternAbout.cacheAside.what": "Looks in a fast cache first and asks the database only for what isn't there.",
  "patternAbout.cacheAside.cost":
    "Readers can see old data until it expires. It doesn't help when nearly every read is for something else.",
  "patternAbout.cacheAside.try":
    "In Live, compare Product database with Catalog: fewer than one read in five gets to the database.",
  "patternAbout.circuitBreaker.what":
    "When a service the page can do without is down, the page stops asking for it, opens without that part, and tries again later.",
  "patternAbout.circuitBreaker.cost":
    "People see less than usual, perhaps without knowing. Where there's no good answer without the service, it only fails faster.",
  "patternAbout.circuitBreaker.try": "In Live, take down Reviews: every page still opens, as quickly as before.",
  "patternAbout.rateLimiter.what":
    "Turns away what a slow service couldn't handle, so that it stays quick for the rest.",
  "patternAbout.rateLimiter.cost":
    "Some callers are refused and have to come back. When they don't need the answer at once, a queue is kinder.",
  "patternAbout.rateLimiter.try":
    "In Live, set Partners to 60 a second: the limiter refuses what is too much, and Slow API stays as quick as before.",
  "patternAbout.autoscaledWorkers.what":
    "Copies of a worker share one queue. More are started when they're busy, and stopped when it's quiet.",
  "patternAbout.autoscaledWorkers.cost":
    "A new copy takes time to start, so a sudden peak still waits. The order isn't kept, and the next service gets more at once.",
  "patternAbout.autoscaledWorkers.try":
    "In Live, set Uploads to 40 a second: more copies are started until the queue is empty. Set it back to 5, and it goes down to one again.",
  "patternAbout.cqrs.what":
    "Keeps a second copy of the data, laid out for reading, so that many readers don't slow down the writes.",
  "patternAbout.cqrs.cost":
    "The copy is always a little behind, and there's more to run. It's only worth it when reading and writing really differ.",
  "patternAbout.cqrs.try":
    "In Live, take down History builder: customers can still read, and the view catches up later.",
  "patternAbout.strangler.what":
    "Puts a front door before an old system and moves its traffic to a new one, a little at a time.",
  "patternAbout.strangler.cost":
    "Both systems run side by side for a long time, often on the same data, and everything depends on the front door.",
  "patternAbout.strangler.try":
    "In Live, compare Old system with New service, which gets one request in ten. Change the shares in Front door.",
  "patternAbout.failover.what":
    "Two servers share the work, and both work all the time. When one is down, the load balancer sends everything to the other.",
  "patternAbout.failover.cost":
    "Each server has to manage alone, so you pay for about twice what you need. The database they share can still fail.",
  "patternAbout.failover.try":
    "In Live, take down Server A: only the requests it was working on fail, and Server B takes the rest.",
} as const;
export default en;
