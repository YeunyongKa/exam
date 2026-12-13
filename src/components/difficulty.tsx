import type { Dictionary } from "@/lib/i18n/dictionaries";
import { DIFFICULTIES, DIFFICULTY_TONE, type Difficulty } from "@/lib/exam/randomize";
import { Field, Select } from "@/components/ui/field";

type Labels = Dictionary["randomize"];

/** Small coloured "ง่าย / ปานกลาง / ยาก" label. */
export function DifficultyBadge({ level, labels, className = "" }: { level: Difficulty; labels: Labels; className?: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${DIFFICULTY_TONE[level]} ${className}`} data-testid="difficulty">
      {labels.levels[level]}
    </span>
  );
}

/** Form field "difficulty": easy / medium / hard / not set. */
export function DifficultySelect({ id, value, labels }: { id: string; value: Difficulty | null | undefined; labels: Labels }) {
  return (
    <Field label={labels.difficulty} htmlFor={id}>
      <Select id={id} name="difficulty" defaultValue={value ?? ""}>
        <option value="">{labels.noLevel}</option>
        {DIFFICULTIES.map((d) => (
          <option key={d} value={d}>
            {labels.levels[d]}
          </option>
        ))}
      </Select>
    </Field>
  );
}
