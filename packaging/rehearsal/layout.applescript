on run argv
    set bundleRef to POSIX file ((item 1 of argv) & "/OpenDesign.app") as alias
    tell application "Finder"
        set folderRef to disk of bundleRef
        open folderRef
        set win to container window of folderRef
        set current view of win to icon view
        set toolbar visible of win to false
        set statusbar visible of win to false
        set bounds of win to {160, 140, 700, 440}
        set opts to icon view options of win
        set arrangement of opts to not arranged
        set icon size of opts to 112
        set text size of opts to 14
        set background color of opts to {63500, 64000, 65000}
        set position of item "OpenDesign.app" of folderRef to {135, 125}
        set position of item "Applications" of folderRef to {405, 125}
        update folderRef without registering applications
        delay 2
        close win
        delay 2
    end tell
end run
