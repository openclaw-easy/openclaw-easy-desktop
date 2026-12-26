import type { ModelChoice } from '../../lib/modelChoices'
import { Select } from '../ui/field'

/** A list of models, in groups if they have one. A current model that is not offered stays visible. */
export function ModelSelect({ label, choices, none, onChange, ...props }: {
  id?: string
  /** For screen readers, where no visible label belongs to it. */
  label?: string
  value: string
  choices: Array<Omit<ModelChoice, 'group'> & { group?: string }>
  /** Text of the choice without a model. */
  none?: string
  disabled?: boolean
  onChange: (ref: string) => void
  className?: string
  'aria-describedby'?: string
}) {
  const { value } = props
  const groups = [...new Set(choices.map(({ group }) => group))]
  const options = (group: string | undefined) =>
    choices.filter((choice) => choice.group === group).map(({ ref, name }) => <option key={ref} value={ref}>{name}</option>)
  return (
    <Select aria-label={label} onChange={(event) => onChange(event.target.value)} {...props}>
      {none !== undefined && <option value="">{none}</option>}
      {value && !choices.some(({ ref }) => ref === value) && <option value={value}>{value}</option>}
      {groups.map((group) => (group ? <optgroup key={group} label={group}>{options(group)}</optgroup> : options(undefined)))}
    </Select>
  )
}
