const count = new Intl.NumberFormat('ar-QA-u-nu-arab');
const rate = new Intl.NumberFormat('ar-QA-u-nu-arab', { style: 'percent', maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('ar-QA-u-nu-arab', { dateStyle: 'long', timeZone: 'UTC' });

const decimal = new Intl.NumberFormat('ar-QA-u-nu-arab', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const change = new Intl.NumberFormat('ar-QA-u-nu-arab', { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero' });

export const numberText = (value: number) => count.format(value);
export const decimalText = (value: number | null) => value === null ? '—' : decimal.format(value);
export const changeText = (value: number | null) => value === null ? '—' : change.format(value);
export const rateText = (value: number | null) => value === null ? '—' : rate.format(value);
export const dateText = (value: string) => date.format(new Date(value));
