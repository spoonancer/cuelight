/** Takes steady noise out of a recording. The preview plays a copy made with the same filter the export uses. */
export const tidied = (amount: number) => amount ? [`afftdn=nr=${(6 + amount * 34).toFixed(1)}:nf=${(-50 + amount * 20).toFixed(1)}:tn=1`] : []
