import { execFile } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  buildWindowsFolderDialogCommand,
  parseLinuxFolderDialogResult,
  parseFolderDialogStdout,
} from '../src/native-folder-dialog.js';

function dialogError(message: string, code: string | number): Error & { code: string | number } {
  const err = new Error(message) as Error & { code: string | number };
  err.code = code;
  return err;
}

describe('native folder dialog helpers', () => {
  it('builds the Windows folder picker command with STA mode', () => {
    const command = buildWindowsFolderDialogCommand();

    expect(command.command).toBe('powershell.exe');
    expect(command.args).toContain('-NoProfile');
    expect(command.args).toContain('-Sta');
    expect(command.args).toContain('-Command');
  });

  it('creates a topmost owner form for the Windows dialog', () => {
    const script = buildWindowsFolderDialogCommand().args[3] ?? '';

    expect(script).toContain('$owner = New-Object System.Windows.Forms.Form;');
    expect(script).toContain('$owner.TopMost = $true;');
    expect(script).toContain('$owner.ShowInTaskbar = $true;');
    expect(script).toContain("$owner.StartPosition = 'CenterScreen';");
  });

  it('writes the selected folder as UTF-8 bytes instead of printing it in the console code page', () => {
    const script = buildWindowsFolderDialogCommand().args[3] ?? '';

    expect(script).toContain('$bytes = [System.Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath);');
    expect(script).toContain('[Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length);');
  });

  // Runs the real command with a stand-in for the dialog, so nothing has to be clicked. The console
  // is put into a legacy code page first, because a PC that already uses UTF-8 would hide the bug.
  // windowsHide gives PowerShell a console of its own, so the terminal running the tests is not changed.
  it.runIf(process.platform === 'win32')('returns a non-ASCII folder path unchanged on Windows', async () => {
    const folder = 'C:\\Users\\Müller\\Café\\作品\\Проекты\\日本語';
    const { command, args } = buildWindowsFolderDialogCommand();
    const legacyConsole = '[Console]::OutputEncoding = [System.Text.Encoding]::GetEncoding(437);';
    const dialogStandIn = [
      `New-Object PSObject -Property @{ Description = ''; ShowNewFolderButton = $false; SelectedPath = '${folder}' };`,
      "$dialog | Add-Member -MemberType ScriptMethod -Name ShowDialog -Value { 'OK' };",
    ].join(' ');
    const script = `${legacyConsole} ${args[3]}`.replace(
      'New-Object System.Windows.Forms.FolderBrowserDialog;',
      () => dialogStandIn,
    );
    expect(script).toContain(dialogStandIn);

    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(command, [...args.slice(0, 3), script], { encoding: 'utf8', windowsHide: true }, (err, out) =>
        err ? reject(err) : resolve(out),
      );
    });

    expect(stdout.trim()).toBe(folder);
  }, 60_000);

  it('passes the owner form into the Windows folder picker', () => {
    const script = buildWindowsFolderDialogCommand().args[3] ?? '';

    expect(script).toContain('$dialog = New-Object System.Windows.Forms.FolderBrowserDialog;');
    expect(script).toContain('$dialog.ShowNewFolderButton = $true;');
    expect(script).toContain('$dialog.ShowDialog($owner)');
    expect(script).toContain('$owner.Dispose();');
  });

  it('parses a selected folder path from stdout', () => {
    expect(parseFolderDialogStdout(null, 'C:\\Users\\Ada\\Project\r\n')).toBe('C:\\Users\\Ada\\Project');
  });

  it('returns null when the dialog is cancelled', () => {
    expect(parseFolderDialogStdout(null, '\r\n')).toBeNull();
  });

  it('returns null when the native dialog command fails', () => {
    expect(parseFolderDialogStdout(new Error('cancelled'), 'C:\\Users\\Ada\\Project\r\n')).toBeNull();
  });

  it('parses a selected Linux folder path from stdout', () => {
    expect(parseLinuxFolderDialogResult(null, '/home/ada/project\n', '')).toBe('/home/ada/project');
  });

  it('keeps Linux cancel quiet even when zenity emits GTK warnings on stderr', () => {
    const err = dialogError('Command failed: zenity', 1);

    expect(parseLinuxFolderDialogResult(err, '', '(zenity:123): Gtk-WARNING **: Theme parsing error\n')).toBeNull();
  });

  it('throws for Linux folder picker display failures', () => {
    const err = dialogError('Command failed: zenity', 1);

    expect(() => parseLinuxFolderDialogResult(err, '', 'Gtk-WARNING **: cannot open display: :99')).toThrow(
      'Could not open folder picker: Gtk-WARNING **: cannot open display: :99',
    );
  });

  it('throws a stable message when zenity is missing', () => {
    const err = dialogError('spawn zenity ENOENT', 'ENOENT');

    expect(() => parseLinuxFolderDialogResult(err, '', '')).toThrow(
      'Could not open folder picker: zenity is not installed',
    );
  });
});
