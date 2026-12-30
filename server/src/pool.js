// Partners are selected separately from the title-restricted 50-card main deck.
export function belongsToPool(row,id,seriesIds,extras) {
  return row.type==='Partner' || seriesIds.includes(row.workId) || row.titleIds.includes(id) ||
    row.isCpSpecial || extras.has(row.cardNumber) || extras.has(row.originalNumber) || row.workId==='ex'
}
