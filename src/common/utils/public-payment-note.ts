export function publicPaymentNote(value:string|null|undefined):string{return(value??'').replace(/\s*\[HMN-PAG:[0-9a-f-]{36}\]/gi,'').trim();}
