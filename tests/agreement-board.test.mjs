import test from 'node:test';
import assert from 'node:assert/strict';
import {agreedCs2Pick, compareCs2Forecast, distinctScheduleCards} from '../src/daily.mjs';

const pair=(probabilityA,controlA,format='Bo3')=>({
 game:'cs2',a:'Acend',b:'NAVI Junior',format,probabilityA,
 model:'lightGBM@replay',research:{approved:true,selected:'lightGBM',version:'replay'},
 control:{probabilityA:controlA},
});

test('consensus requires the same favorite, 55% from each model and known series format',()=>{
 assert.equal(agreedCs2Pick(pair(.6955,.5464)),null);
 assert.equal(agreedCs2Pick(pair(.617,.522)),null);
 assert.equal(agreedCs2Pick(pair(.62,.42)),null);
 assert.equal(agreedCs2Pick(pair(.8,.8,null)),null);
 assert.equal(agreedCs2Pick(pair(.55,.55)),'Acend');
 assert.equal(agreedCs2Pick(pair(.42,.4)),'NAVI Junior');
 assert.equal(compareCs2Forecast(pair(.504,.414)).group,'different');
});

const main={id:'agenda-cs2-1865626',game:'cs2',date:'2026-12-18T14:00:00Z',
 a:'Lazer Cats',b:'BIG Academy',format:'Bo3',status:'upcoming'};
const copy={...main,id:'oddslink-cs2-demo',a:main.b,b:main.a,format:null};
test('schedule shows the canonical Lazer Cats Bo3, not its formatless line',()=>{
 assert.deepEqual(distinctScheduleCards([copy,main]),[main]);
 assert.deepEqual(distinctScheduleCards([copy]),[copy]);
 assert.deepEqual(distinctScheduleCards([copy,{...main,status:'finished'}]),[{...main,status:'finished'}]);
});

test('schedule leaves separate starts, uncertain joins and recorded outcomes intact',()=>{
 for(const rows of [
  [copy,{...main,date:'2026-12-18T16:30:00Z'}],
  [copy,main,{...main,id:'agenda-cs2-23456'}],
  [copy,{...copy,id:'oddslink-cs2-second'},main],
  [{...copy,status:'finished',winner:copy.b},main],
  [{...copy,format:'Bo1'},main],
 ])assert.deepEqual(distinctScheduleCards(rows),rows);
});
