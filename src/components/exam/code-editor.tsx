"use client";

import { useEffect, useRef } from "react";
import Editor, { loader, type Monaco, type OnMount } from "@monaco-editor/react";
import type { editor as MonacoEditor } from "monaco-editor";
import { registerLanguageHelpers, updateMarkers } from "./language-helpers";

// Monaco is served by this app (scripts/copy-monaco.mjs), never from a CDN.
loader.config({ paths: { vs: "/monaco/vs" } });

export type EditorTheme = "light" | "dark";

export type CodeEditorHandle = {
  setValue: (value: string) => void;
  focus: () => void;
};

/**
 * Monaco Editor for one question. Each (question, language) pair has its own
 * model (`path`), so undo history and cursor survive switching questions.
 */
export function CodeEditor({
  path,
  language,
  defaultValue,
  onChange,
  onSave,
  onBlur,
  onRun,
  readOnly,
  theme,
  fontSize,
  loadingLabel,
  ariaLabel,
  handleRef,
}: {
  path: string;
  language: string;
  defaultValue: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onBlur: () => void;
  /** Ctrl/⌘+Enter. */
  onRun?: () => void;
  readOnly: boolean;
  theme: EditorTheme;
  fontSize: number;
  loadingLabel: string;
  ariaLabel: string;
  handleRef: React.RefObject<CodeEditorHandle | null>;
}) {
  // Commands registered on mount call the latest callbacks through refs.
  const saveRef = useRef(onSave);
  const blurRef = useRef(onBlur);
  const runRef = useRef(onRun);
  useEffect(() => {
    saveRef.current = onSave;
    blurRef.current = onBlur;
    runRef.current = onRun;
  }, [onSave, onBlur, onRun]);

  const beforeMount = (monaco: Monaco) => {
    registerLanguageHelpers(monaco);
  };

  const onMount: OnMount = (editor: MonacoEditor.IStandaloneCodeEditor, monaco: Monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current?.());
    editor.onDidBlurEditorText(() => blurRef.current());

    // Syntax underlines: on load, on model switch, and shortly after typing.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lint = () => {
      const model = editor.getModel();
      updateMarkers(monaco, model, model?.getLanguageId() ?? "");
    };
    lint();
    editor.onDidChangeModel(lint);
    editor.onDidChangeModelContent(() => {
      clearTimeout(timer);
      timer = setTimeout(lint, 300);
    });
    handleRef.current = {
      setValue: (value: string) => {
        const model = editor.getModel();
        if (!model) return;
        // pushEditOperations keeps "reset to starter code" undoable.
        editor.pushUndoStop();
        model.pushEditOperations([], [{ range: model.getFullModelRange(), text: value }], () => null);
        editor.pushUndoStop();
      },
      focus: () => editor.focus(),
    };
  };

  return (
    <Editor
      height="100%"
      path={path}
      language={language}
      defaultValue={defaultValue}
      theme={theme === "dark" ? "vs-dark" : "light"}
      keepCurrentModel
      loading={<span className="text-sm text-slate-500">{loadingLabel}</span>}
      beforeMount={beforeMount}
      onMount={onMount}
      onChange={(v) => onChange(v ?? "")}
      options={{
        readOnly,
        domReadOnly: readOnly,
        fontSize,
        fontFamily: "ui-monospace, SFMono-Regular, 'Cascadia Code', Menlo, Consolas, monospace",
        lineNumbers: "on",
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
        autoIndent: "full",
        renderWhitespace: "selection",
        bracketPairColorization: { enabled: true },
        guides: { indentation: true, bracketPairs: true },
        matchBrackets: "always",
        quickSuggestions: { other: true, comments: false, strings: false },
        suggestOnTriggerCharacters: true,
        wordBasedSuggestions: "currentDocument",
        tabCompletion: "on",
        formatOnPaste: false,
        ariaLabel,
        // Students do not need links or the AI-style inline suggestions.
        links: false,
        inlineSuggest: { enabled: false },
        contextmenu: true,
      }}
    />
  );
}
