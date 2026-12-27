import {PRODUCT_STUDIO_CONTROLS} from './product-studio.js';

// Only view data belongs here. The Agent view route also accepts read-only sessions.
const flag = {type:'boolean'};
const name = {type:'string', minLength:1, maxLength:60, pattern:'^(?!\\s*$)[^\\u0000-\\u001f\\u007f]+$'};
const action = (id, properties = {}, required = Object.keys(properties)) => ({
  type:'object', additionalProperties:false,
  properties:{action:{const:id}, ...properties}, required:['action', ...required]
});
const studioProperties = Object.fromEntries(Object.entries(PRODUCT_STUDIO_CONTROLS)
  .map(([key, {minimum, maximum}]) => [key, {type:'number', minimum, maximum}]));
const render = {
  mode:{enum:['modeling','inspect','product']},
  background:{type:'string', pattern:'^#[0-9a-fA-F]{6}$', maxLength:7},
  showGuides:flag, contactShadow:flag, calibrateMetal:flag,
  studio:{type:'object', additionalProperties:false, properties:studioProperties,
    anyOf:Object.keys(studioProperties).map(key => ({required:[key]}))}
};

export const EXPERIENCE_SCHEMA = {
  oneOf:[
    {...action('render', render, []), anyOf:Object.keys(render).map(key => ({required:[key]}))},
    action('layout', {layout:{enum:['single','dual','quad']}}),
    action('transparency', {enabled:flag}),
    action('idle', {enabled:flag}),
    action('zoomToCursor', {enabled:flag}),
    action('focus', {zoom:{type:'number', minimum:1, maximum:4}}, []),
    action('pivot', {point:{type:'array', minItems:3, maxItems:3, items:{type:'number'}}}),
    action('previous'),
    action('next'),
    action('bookmarkSave', {name, overwrite:flag}, ['name']),
    action('bookmarkRestore', {name}),
    action('bookmarkRemove', {name}),
    action('lightSweep',{operation:{enum:['start','stop','play','pause','reverse','reset']}}),
    action('lightSweep',{operation:{const:'set'},settings:{type:'object',additionalProperties:false,
      properties:{
        azimuth:{type:'number',minimum:-180,maximum:180},
        environmentRotation:{type:'number',minimum:-180,maximum:180},
        elevation:{type:'number',minimum:-80,maximum:80},
        width:{type:'number',minimum:.025,maximum:.5},
        strength:{type:'number',minimum:.1,maximum:4}
      },anyOf:['azimuth','environmentRotation','elevation','width','strength'].map(key=>({required:[key]}))}}),
    action('seamLocation', {operation:{enum:['locate','return']}}),
    action('compareCapture', {slot:{enum:['A','B']}}),
    action('compareRestore'),
    action('compareClear')
  ]
};
