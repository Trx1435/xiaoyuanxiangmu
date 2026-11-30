import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPickup,nearestPickupPoint,pickupAssessment,pickupPoints } from '../frontend/src/pickup-policy.mjs';
import { dorms } from '../frontend/src/places.mjs';

test('classification combines the 1000-yuan boundary with the importance of an item',()=>{
  assert.equal(classifyPickup({title:'折叠伞',estimatedValue:'999.99'}).tier,'ordinary');
  assert.equal(classifyPickup({title:'折叠伞',estimatedValue:1000}).tier,'protected');
  for (const title of ['黑色耳机','钥匙串','学生证','手机']) {
    assert.equal(classifyPickup({title,estimatedValue:50},{important:false}).tier,'protected');
  }
  assert.equal(classifyPickup({title:'无标识袋子'}).source,'unconfirmed');
  assert.equal(classifyPickup({title:'无标识袋子'},{important:true}).source,'model');
  assert.throws(()=>classifyPickup({title:'水杯',estimatedValue:'免费'}));
});

test('proposed desks cover dorm buildings and route along the modeled campus paths',()=>{
  assert.equal(pickupPoints.filter(p=>p.type==='dorm').length,dorms.length);
  assert.ok(pickupPoints.every(p=>p.status==='planned'&&p.room===null));
  assert.equal(nearestPickupPoint('jiangxin')?.id,'jiangxin');
  assert.ok(nearestPickupPoint('c2')?.distance>0);
  assert.equal(pickupAssessment({title:'普通雨伞',locationId:'c2'}).pickupPoint,null);
  assert.ok(pickupAssessment({title:'钥匙',locationId:'c2'}).pickupPoint);
});
