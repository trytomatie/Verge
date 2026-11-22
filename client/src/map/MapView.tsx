// The map: a PixiJS canvas that fills its parent. All drawing and input lives in MapStage (stage.ts);
// this component only creates it once, hands it the latest props and forwards game events.
import { useEffect, useRef } from 'react';
import type { GameEvent } from '../../../shared/protocol.ts';
import { onEvent } from '../net.ts';
import type { MapViewProps } from './api.ts';
import { MapStage } from './stage.ts';

type Props = MapViewProps & {
  /** Event source (default: the server connection); the dev harness passes its own. */
  subscribe?: (f: (e: GameEvent) => void) => () => void;
};

export function MapView(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<MapStage | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    let dead = false;
    let st: MapStage | null = null;
    MapStage.create(host.current!, () => latest.current).then(s => {
      if (dead) return s.destroy();
      st = stage.current = s;
      s.start();
    });
    return () => {
      dead = true;
      st?.destroy();
      stage.current = null;
    };
  }, []);

  useEffect(() => {
    stage.current?.update();
  });

  const subscribe = props.subscribe || onEvent;
  useEffect(() => subscribe(e => stage.current?.event(e)), [subscribe]);

  return <div ref={host} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', touchAction: 'none', userSelect: 'none' }} />;
}

export default MapView;
