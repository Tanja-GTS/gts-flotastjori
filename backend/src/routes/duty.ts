import { Router } from 'express';
import {
  deleteDutyChange,
  getDutyCheck,
  getDutyNow,
  getDutyPreview,
  getDutySchedule,
  postDutyChange,
  postDutyTestEmail,
} from '../controllers/dutyController';

export const dutyRouter = Router();

dutyRouter.get('/now', getDutyNow);
dutyRouter.get('/check', getDutyCheck);
dutyRouter.get('/preview', getDutyPreview);
dutyRouter.post('/test-email', postDutyTestEmail);
dutyRouter.get('/schedule', getDutySchedule);
dutyRouter.post('/changes', postDutyChange);
dutyRouter.delete('/changes/:id', deleteDutyChange);
