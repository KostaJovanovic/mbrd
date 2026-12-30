import 'APP/main.ts';
import { snapshot, diff, layDelta } from 'APP/timeline.ts';
import * as state from 'APP/state.ts';
import { layNarrow } from './narrow.ts';
(window as any).x = { snapshot, diff, layDelta, layNarrow, ...state };
