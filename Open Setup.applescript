-- Review this file in Script Editor. Press Run to open Skylight Everyday setup.
-- This uses a local copy of Node.js and the setup.mjs file in this folder.
use framework "Foundation"
use framework "AppKit"
use scripting additions

on setupFolder()
    try
        set doc to current application's NSDocumentController's sharedDocumentController()'s currentDocument()
        set docURL to doc's fileURL()
        if (docURL's lastPathComponent() as text) is "Open Setup.applescript" then
            return (docURL's URLByDeletingLastPathComponent()'s |path|() as text) & "/"
        end if
    end try
    return POSIX path of (choose folder with prompt "Choose the extracted Skylight Everyday folder containing Open Setup.applescript and setup.mjs.")
end setupFolder

on nodeCommand()
    set homeDir to current application's NSHomeDirectory() as text
    set cleanEnv to "/usr/bin/env -i HOME=" & quoted form of homeDir & " PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=en_US.UTF-8 "
    set candidates to {}
    repeat with appRoot in {"/Applications/", homeDir & "/Applications/"}
        repeat with appName in {"ChatGPT", "Codex"}
            set resourcesDir to appRoot & appName & ".app/Contents/Resources/"
            set end of candidates to resourcesDir & "node"
            set end of candidates to resourcesDir & "cua_node/bin/node"
        end repeat
    end repeat
    repeat with nodePath in (candidates & {"/opt/homebrew/bin/node", "/usr/local/bin/node"})
        try
            set cmd to cleanEnv & quoted form of (nodePath as text)
            set majorVersion to do shell script cmd & " -p 'parseInt(process.versions.node, 10)'"
            if (majorVersion as integer) ≥ 22 then return cmd
        end try
    end repeat
    return missing value
end nodeCommand

on run
    set sourceDir to setupFolder()
    set setupFile to quoted form of (sourceDir & "setup.mjs")
    try
        do shell script "test -f " & setupFile & " && test ! -L " & setupFile & " && test -f " & quoted form of (sourceDir & "Open Setup.applescript")
    on error
        display alert "Cannot find Skylight Everyday setup" message "Extract the complete download and keep Open Setup.applescript and setup.mjs together."
        return
    end try
    set cmd to nodeCommand()
    if cmd is missing value then
        display alert "Node.js 22 or later is required" message "Install the LTS release from nodejs.org, then press Run again."
        return
    end if
    try
        do shell script cmd & " " & setupFile
    on error number errorCode
        if errorCode is 2 then return -- The setup window already explained what happened.
        display alert "Skylight Everyday setup stopped" message ("Check the setup window and the extracted folder. If macOS blocked a file, stop and check with the sender. Error " & errorCode & ".")
    end try
end run
