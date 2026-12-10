import express from 'express';
import { createSmartMealController } from './smartMealController.js';

export function createSmartMealRouter(dependencies) {
  const router = express.Router();
  router.post('/recommend', createSmartMealController(dependencies));
  return router;
}
