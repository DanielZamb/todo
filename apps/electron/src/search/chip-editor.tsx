import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import type { Token } from "@ui-sdk/react/token-input";
import { useLayoutEffect, useRef, useState } from "react";

export function ChipEditor({
  chip,
  replace,
  cancel,
}: {
  chip: Token;
  replace: (word: string, event: Event) => boolean;
  cancel: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [word, setWord] = useState(chip.value);
  const [invalid, setInvalid] = useState(false);

  useLayoutEffect(() => {
    field.current?.select();
  }, []);

  return (
    <form
      className="task-search-edit flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!replace(word, event.nativeEvent)) setInvalid(true);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        cancel();
      }}
    >
      <Input
        ref={field}
        aria-label={`Replace filter ${chip.label}`}
        aria-invalid={invalid || undefined}
        value={word}
        spellCheck={false}
        onChange={(event) => {
          setWord(event.currentTarget.value);
          setInvalid(false);
        }}
      />
      <Button type="submit" className="shell-control">
        Replace filter
      </Button>
      <Button className="shell-control" onClick={cancel}>
        Cancel replacement
      </Button>
      {invalid && <p role="alert">Enter one complete filter word.</p>}
    </form>
  );
}
