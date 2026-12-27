// The workbench and the page must validate the same identity before any edit.
const str={type:'string',minLength:1};
const object=(properties,required)=>({type:'object',additionalProperties:false,properties,required});
export const IDENTITY_CONTEXT_SCHEMA=object({sessionId:str,documentId:str,documentInstanceId:str,revision:{type:'integer',minimum:0},expectedRevision:{type:'integer',minimum:0}},['sessionId','documentId','documentInstanceId']);
