import { Router } from 'express';
import { getCityData } from '../controllers/cityController.js';

const router = Router();

router.get('/', getCityData);

export default router;
