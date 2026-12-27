# filepeek

A Claude Code mod that makes the files, images and links in Claude's replies clickable.

- **Paths become links.** Absolute paths (`/Users/…`, `/home/…`, `C:\…`, `~/…`) and URLs in a reply are drawn as links in code colour, so you can tell they are clickable.
- **A row for every file.** Under each reply, every file, folder or URL it mentions that exists gets its own row: an icon, the name and the folder. The row lights up when the pointer is over it, and a click opens it.
- **Show in Finder / Explorer / folder.** Each file's row ends with a button that shows the file in its folder. Files Claude sends you get the same row.
- **Images open in a side pane.** Click an image and it opens in a pane next to the chat, with buttons to open it in its app or show it in its folder (plus Quick Look on macOS). Other files open in their default app, folders in your file manager, URLs in your browser.
- **Works on macOS, Windows and Linux.**
- **English and Turkish.** The text follows Claude Code's language setting, or your locale when that setting is empty.

```
⏺ The before/after board is ready: `/Users/me/Desktop/board.jpg`

  ⎿  📷 board.jpg  ~/Desktop  ↗ Show in Finder
     📄 notes.md  ~/projects/catalog  ↗ Show in Finder
     🔗 example.com/docs
```

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install filepeek --marketplace grxtor/filepeek
```

Answer `y` to add the marketplace, then choose a scope (user is the first one).

From a shell:

```
claude plugin install filepeek --marketplace grxtor/filepeek
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `grxtor/filepeek`, then Add plugin.

## Use

- Click a path, a row under a reply, or a link.
- `/peek` opens the preview pane; `/peek ~/Desktop/photo.jpg` previews that file.
- Mouse clicks work in Claude Code's fullscreen terminal UI, where the terminal reports clicks to Claude Code. Elsewhere the links still open with your terminal's own Cmd+click or Ctrl+click.

## Requirements

- **Image previews in the pane** need Python 3 with Pillow (`pip install pillow`). Without it everything else still works and the pane offers "Open" instead.
- **Real pictures** are drawn in iTerm2, Ghostty, kitty and WezTerm. Other terminals get a colour block preview.
- **Opening files** uses `open` on macOS, `Start-Process` (PowerShell) on Windows and `xdg-open` on Linux.

## Türkçe

Claude'un yanıtlarındaki dosya yollarını, görselleri ve linkleri tıklanabilir yapar. Her yanıtın altında, geçen her dosya için bir satır çıkar. Satır, üzerine gelince yanar, tıklayınca açılır; sonundaki düğme dosyayı klasöründe (Finder'da) gösterir. Görseller yan panelde açılır. Claude Code'un dil ayarı Türkçeyse arayüz Türkçe görünür. Kurulum yukarıdaki satırla yapılır. Panel komutu `/peek`.

## License

MIT
