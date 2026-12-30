// Native macOS form for Skylight Everyday. Run by mac.mjs over private pipes.
// The model contains display text and choices only. Never evaluate it as code.
ObjC.import('AppKit')

function screenFor(model) {
  const home = '“' + model.household + '”'
  switch (model.step) {
    case 'credentials':
      return ['person.crop.circle', 'Sign in to Skylight',
        'Skylight Everyday sends your details to app.ourskylight.com. It never saves your password. Keep your login and verification code out of chat.',
        'Sign In', 'Cancel']
    case 'code':
      return ['envelope.fill', model.retry ? 'Check the code and try again' : 'Check your email',
        'Enter the six-digit code from the latest Skylight email to continue setting up Skylight Everyday.',
        'Verify', 'Cancel']
    case 'household':
      return ['house.fill', 'Choose your household',
        'Which household should Dot use? If yours is missing, cancel and check your Skylight invitation.',
        'Continue', 'Cancel']
    case 'install':
      return ['checklist', 'Connect this household?',
        home + '\n\nSkylight Everyday will add a local connector to your Codex settings. Your login Keychain protects the saved session. Other software under your Mac login could use that session.\n\nSetup won’t change any tasks or lists.',
        'Install and Connect', 'Cancel']
    case 'connected':
      return ['checkmark.circle.fill', 'Skylight is connected',
        'Quit and reopen Dot. In a new chat, ask “Use Skylight Everyday to show me my household and lists.”\n\nCheck that you see ' + home + ' before making changes.',
        'Done']
    case 'manage':
      return ['house.fill', 'Manage Skylight Everyday',
        'Sign in again to update the connector or switch households. You can also remove it from this Mac.',
        'Sign In Again', 'Disconnect…', 'Cancel']
    case 'disconnect':
      return ['minus.circle', 'Disconnect Skylight Everyday?',
        'This removes the connector, settings and saved session from this Mac. Your household data stays in Skylight. The session may still be valid on Skylight’s servers.',
        'Cancel', 'Disconnect']
    case 'disconnected':
      return ['checkmark.circle.fill', 'Skylight is disconnected', 'Quit and reopen Dot to finish removing Skylight Everyday from this Mac.', 'Done']
    case 'failed':
      return ['exclamationmark.triangle.fill', 'Setup stopped', model.message, 'Close']
    default: throw new Error('Unknown step')
  }
}

// Use native views for the artwork and both columns. Keep the full card visible
// at its original aspect ratio, in light and dark appearances.
function welcome(model) {
  const card = $.NSImage.alloc.initWithContentsOfFile(model.card)
  if (!card || card.isNil()) throw new Error('Missing welcome card')
  const window = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer(
    $.NSMakeRect(0, 0, 638, 404), $.NSWindowStyleMaskTitled, $.NSBackingStoreBuffered, false)
  window.title = 'Skylight Everyday for Dot'
  window.releasedWhenClosed = false
  window.hidesOnDeactivate = false
  const view = window.contentView
  const art = $.NSImageView.alloc.initWithFrame($.NSMakeRect(18, 17, 296, 370))
  art.image = card
  art.imageScaling = $.NSImageScaleProportionallyUpOrDown
  art.wantsLayer = true
  art.layer.cornerRadius = 10
  art.layer.masksToBounds = true
  art.setAccessibilityLabel('Merry Christmas, Marcus. A gloved hand holds an espresso martini. Dot says, “I checked the list twice.”')
  view.addSubview(art)

  function text(value, top, height, size, weight, color) {
    const label = $.NSTextField.wrappingLabelWithString(value)
    label.font = $.NSFont.systemFontOfSizeWeight(size, weight)
    label.textColor = color
    label.frame = $.NSMakeRect(340, 404 - top - height, 276, height)
    label.selectable = false
    view.addSubview(label)
  }
  text('Connect Skylight\nto Dot', 32, 68, 26, $.NSFontWeightBold, $.NSColor.labelColor)
  text('Add groceries, check off tasks and move one-time chores by asking Dot. You’ll choose a household next.', 111, 72, 15, $.NSFontWeightRegular, $.NSColor.labelColor)
  text('Before you sign in', 198, 24, 14, $.NSFontWeightSemibold, $.NSColor.labelColor)
  text('This independent connector requests full Skylight account access. Dot can read profiles, lists and tasks. Household members can see changes. Data Dot reads may appear in chat.', 223, 114, 13, $.NSFontWeightRegular, $.NSColor.secondaryLabelColor)

  ObjC.registerSubclass({
    name: 'SkylightWelcomeActions', superclass: 'NSObject',
    methods: {
      'startSetup:': { types: ['void', ['id']], implementation: function () { $.NSApplication.sharedApplication.stopModalWithCode(1) } },
      'cancelSetup:': { types: ['void', ['id']], implementation: function () { $.NSApplication.sharedApplication.stopModalWithCode(0) } }
    }
  })
  const actions = $.SkylightWelcomeActions.alloc.init
  function button(title, action, key, left, width) {
    const control = $.NSButton.buttonWithTitleTargetAction(title, actions, action)
    control.bezelStyle = $.NSBezelStyleRounded
    control.controlSize = $.NSControlSizeLarge
    control.frame = $.NSMakeRect(left, 21, width, 38)
    control.keyEquivalent = key
    view.addSubview(control)
    return control
  }
  const cancel = button('Cancel', 'cancelSetup:', '\u001b', 387, 99)
  const start = button('Continue', 'startSetup:', '\r', 491, 123)
  window.defaultButtonCell = start.cell
  window.initialFirstResponder = start
  window.center
  return { window, start, cancel, actions }
}

function form(model, warning) {
  if (model.step === 'intro') return welcome(model)
  const copy = screenFor(model)
  const alert = $.NSAlert.alloc.init
  alert.messageText = copy[1]
  alert.informativeText = copy[2] + (warning ? '\n\n' + warning : '')
  const icon = $.NSImage.imageWithSystemSymbolNameAccessibilityDescription(copy[0], 'Skylight Everyday')
  if (icon && !icon.isNil()) {
    const tint = model.step === 'failed' ? $.NSColor.systemOrangeColor :
      /^(connected|disconnected)$/.test(model.step) ? $.NSColor.systemGreenColor : $.NSColor.controlAccentColor
    const config = $.NSImageSymbolConfiguration.configurationWithHierarchicalColor(tint)
    alert.icon = icon.imageWithSymbolConfiguration(config)
  }
  for (let i = 3; i < copy.length; ++i) {
    const button = alert.addButtonWithTitle(copy[i])
    if (copy[i] === 'Cancel' && i > 3) button.keyEquivalent = '\u001b'
    if (copy[i] === 'Disconnect') button.hasDestructiveAction = true
  }
  const width = 330
  const height = model.step === 'credentials' ? 120 : model.step === 'code' ? 58 :
    model.step === 'household' ? 36 : 1
  const box = $.NSView.alloc.initWithFrame($.NSMakeRect(0, 0, width, height))
  let first = null, password = null, choices = null
  function field(title, y, secret) {
    const label = $.NSTextField.labelWithString(title)
    label.frame = $.NSMakeRect(2, y + 32, width - 4, 19)
    label.font = $.NSFont.systemFontOfSizeWeight(12, $.NSFontWeightMedium)
    box.addSubview(label)
    const input = (secret ? $.NSSecureTextField : $.NSTextField).alloc.initWithFrame($.NSMakeRect(0, y, width, 28))
    input.font = $.NSFont.systemFontOfSize(15)
    input.bezelStyle = $.NSTextFieldRoundedBezel
    input.setAccessibilityLabel(title)
    box.addSubview(input)
    return input
  }
  if (model.step === 'credentials') {
    first = field('Skylight email', 67, false)
    password = field('Password', 6, true)
    first.nextKeyView = password
  } else if (model.step === 'code') {
    first = field('Verification code', 4, true)
  } else if (model.step === 'household') {
    choices = $.NSPopUpButton.alloc.initWithFramePullsDown($.NSMakeRect(0, 4, width, 28), false)
    choices.setAccessibilityLabel('Skylight household')
    // Prefix each label to keep identical or truncated titles distinct in AppKit.
    model.labels.forEach(function (name, i) { choices.addItemWithTitle((i + 1) + '.  ' + name) })
    box.addSubview(choices)
  }
  alert.accessoryView = box
  alert.layout
  const window = alert.window
  window.title = 'Skylight Everyday'
  if (first || choices) window.initialFirstResponder = first || choices
  return { alert, window, first, password, choices }
}

function ask(model) {
  let warning = ''
  for (;;) {
    const ui = form(model, warning)
    $.NSApplication.sharedApplication.activateIgnoringOtherApps(true)
    if (model.step === 'intro') {
      const accepted = Number($.NSApplication.sharedApplication.runModalForWindow(ui.window)) === 1
      ui.window.orderOut(null)
      return accepted ? true : null
    }
    const index = ui.alert.runModal - 1000
    ui.window.orderOut(null)
    if (model.step === 'disconnect') return index === 1 ? true : null
    if (model.step === 'manage') return index === 0 ? '1' : index === 1 ? '2' : null
    if (index !== 0) return null
    if (model.step === 'credentials') {
      const email = ObjC.unwrap(ui.first.stringValue).trim()
      const password = ObjC.unwrap(ui.password.stringValue)
      ui.password.stringValue = ''
      if (email && password) return { email, password }
      warning = 'Enter both your email and password.'
    } else if (model.step === 'code') {
      const code = ObjC.unwrap(ui.first.stringValue).trim()
      ui.first.stringValue = ''
      if (/^\d{6}$/.test(code)) return code
      warning = 'Enter all six digits.'
    } else if (model.step === 'household') {
      const selected = Number(ui.choices.indexOfSelectedItem)
      return selected < 0 ? null : String(selected + 1)
    } else return true
  }
}

// A standalone AppKit process needs a standard Edit menu for keyboard paste.
function editingMenu() {
  const menu = $.NSMenu.alloc.init
  const actions = $.NSMenu.alloc.initWithTitle('Edit')
  const item = menu.addItemWithTitleActionKeyEquivalent('Edit', null, '')
  item.submenu = actions
  actions.addItemWithTitleActionKeyEquivalent('Cut', 'cut:', 'x')
  actions.addItemWithTitleActionKeyEquivalent('Copy', 'copy:', 'c')
  actions.addItemWithTitleActionKeyEquivalent('Paste', 'paste:', 'v')
  actions.addItemWithTitleActionKeyEquivalent('Select All', 'selectAll:', 'a')
  $.NSApplication.sharedApplication.mainMenu = menu
}

function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const model = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding)))
  $.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyAccessory)
  if (model.step === 'credentials' || model.step === 'code') editingMenu()
  const answer = ask(model)
  $.NSFileHandle.fileHandleWithStandardOutput.writeData($(JSON.stringify(answer)).dataUsingEncoding($.NSUTF8StringEncoding))
}
