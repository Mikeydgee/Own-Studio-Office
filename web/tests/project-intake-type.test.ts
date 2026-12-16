import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectTypeFromEnquiry } from '../lib/project.ts';

test('ordinary home and office design enquiries are not silently preselected as eDesign', () => {
  assert.equal(projectTypeFromEnquiry('Home design'), 'Residential');
  assert.equal(projectTypeFromEnquiry('Office design'), 'Commercial');
  assert.equal(projectTypeFromEnquiry('home_design'), 'Residential');
  assert.equal(projectTypeFromEnquiry('Retail interior design'), 'Commercial');
});

test('only a clearly named eDesign service is suggested as eDesign', () => {
  for (const label of ['eDesign', 'E-Design', ' e design ', 'E‑design enquiry']) {
    assert.equal(projectTypeFromEnquiry(label), 'eDesign', label);
  }
  assert.equal(projectTypeFromEnquiry('Bespoke redesign'), '');
  assert.equal(projectTypeFromEnquiry('Hospitality'), 'Commercial');
  assert.equal(projectTypeFromEnquiry('Residential interiors'), 'Residential');
});

test('ambiguous or unclear enquiry types stay unselected for the studio to decide', () => {
  for (const label of [null, undefined, '', 'Please advise', 'Residential or commercial', 'Home office design', 'Residential or eDesign', 'Homewares']) {
    assert.equal(projectTypeFromEnquiry(label), '', label ?? 'no source label');
  }
});
