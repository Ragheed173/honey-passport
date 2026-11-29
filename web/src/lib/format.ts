const count = new Intl.NumberFormat('ar-QA-u-nu-arab');
const rate = new Intl.NumberFormat('ar-QA-u-nu-arab', { style: 'percent', maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('ar-QA-u-nu-arab', { dateStyle: 'long', timeZone: 'UTC' });

export const numberText = (value: number) => count.format(value);
export const rateText = (value: number | null) => value === null ? '—' : rate.format(value);
export const dateText = (value: string) => date.format(new Date(value));
