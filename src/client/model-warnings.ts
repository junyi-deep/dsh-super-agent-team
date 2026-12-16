import type { ModelCatalogFailure } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'

// DSH renders provider failures as siblings immediately above the model list.
// They have no provider attributes. Check the localized caption against the
// directory before hiding a row, including when React reuses it after a refresh.
export function acpWarningRows(
  menu: Element,
  failures: readonly ModelCatalogFailure[],
  t: TranslateNS<'model'>,
) {
  const rows: Element[] = []
  if (!failures.length) return rows
  let row = menu.querySelector(':scope > div[role="menu"]')?.previousElementSibling
  for (let i = failures.length - 1; i >= 0 && row; i--, row = row.previousElementSibling) {
    const { id, name, message } = failures[i]!
    if (
      id.startsWith('acp-') &&
      row.tagName === 'DIV' &&
      row.childElementCount === 2 &&
      row.firstElementChild?.tagName === 'SPAN' &&
      row.lastElementChild?.tagName === 'BUTTON' &&
      row.firstElementChild.textContent === t('warning.groupLoad', { name, message })
    ) {
      rows.push(row)
    }
  }
  return rows
}
