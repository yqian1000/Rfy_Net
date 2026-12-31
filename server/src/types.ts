export interface Row {
  type: string
  cardNumber: string
  originalNumber: string
  entityNumber: string
  titleIds: string[]
  workId: string
  isCpSpecial?: boolean
  attributes?: string[]
  traits?: string[]
  attribute?: string
}
export interface PoolCard extends RowCard {
  attributes: string[] | null
  id: string
  image: boolean
  tags: string[]
  cost: number
  attack: number
  defense: number
  rarity: string
}
interface RowCard {
  type: 'Character' | 'Partner' | 'Rebirth'
  entityNumber: string
  name: string
  effect: string
}
export type Catalog = Map<string, { row: Row; card: PoolCard }>
