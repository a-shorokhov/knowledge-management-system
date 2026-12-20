import type { CSSProperties } from 'react';

import { classNames } from '../../utils/classNames';
import styles from './WorkspaceSkeletons.module.scss';

interface SkelProps {
  width: number | string;
  height: number | string;
  strong?: boolean;
  circle?: boolean;
  marginBottom?: number;
  style?: CSSProperties;
}

function Skel({ width, height, strong = false, circle = false, marginBottom, style }: SkelProps) {
  return (
    <span
      className={classNames(styles.skel, strong ? styles.skelStrong : undefined, circle ? styles.skelCircle : undefined)}
      style={{ width, height, marginBottom, ...style }}
    />
  );
}

function PageHeaderPlaceholder() {
  return (
    <div className={styles.pageHeaderBlock}>
      <Skel width={210} height={22} />
      <div className={styles.launchHeaderRow} style={{ marginTop: 10 }}>
        <div className={styles.launchTitleGroup}>
          <Skel width={128} height={34} strong />
          <Skel width={84} height={28} />
        </div>
        <Skel width={104} height={36} />
      </div>
    </div>
  );
}

function TabsPlaceholder() {
  return (
    <div className={styles.tabsRow}>
      <Skel width={52} height={14} />
      <Skel width={96} height={14} />
      <Skel width={132} height={14} />
      <Skel width={64} height={14} />
      <Skel width={78} height={14} />
    </div>
  );
}

export function OverviewLoadingSkeleton() {
  return (
    <>
      <span role="status" className="visually-hidden">
        Загрузка запуска…
      </span>
      <PageHeaderPlaceholder />
      <TabsPlaceholder />
      <div className={styles.overviewGrid}>
        <section className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <Skel width={144} height={24} strong />
            <Skel width={104} height={32} />
          </div>
          <Skel width={124} height={14} marginBottom={18} />
          <div className={styles.metaTilesGrid}>
            {[0, 1, 2].map((index) => (
              <div key={index} className={styles.metaTile} style={{ background: '#f7f7f7' }}>
                <Skel width={84} height={10} marginBottom={10} />
                <Skel width={112} height={18} strong />
              </div>
            ))}
          </div>
          <div className={styles.panelDivider} />
          <div className={styles.infoStack}>
            <div>
              <Skel width={96} height={12} marginBottom={8} />
              <Skel width="100%" height={14} marginBottom={6} />
              <Skel width="66%" height={14} />
            </div>
            <div>
              <Skel width={88} height={12} marginBottom={8} />
              <Skel width="100%" height={14} marginBottom={6} />
              <Skel width="58%" height={14} />
            </div>
            <div>
              <Skel width={102} height={12} marginBottom={8} />
              <Skel width="78%" height={14} />
            </div>
          </div>
        </section>
        <aside className={styles.panelCardSubtle}>
          <Skel width={78} height={22} marginBottom={18} strong />
          <div className={styles.summaryList}>
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className={styles.summaryRow}>
                <Skel width={84} height={14} />
                <Skel width={44} height={14} strong />
              </div>
            ))}
          </div>
        </aside>
      </div>
    </>
  );
}

function MaterialSectionPlaceholder() {
  return (
    <section className={styles.sectionGroupCard}>
      <div className={styles.sectionGroupHeader}>
        <div className={styles.sectionGroupTitle}>
          <Skel width={16} height={16} circle />
          <Skel width={280} height={18} strong />
        </div>
        <div className={styles.sectionGroupActions}>
          <Skel width={88} height={32} />
          <Skel width={32} height={32} />
        </div>
      </div>
      {[0, 1].map((index) => (
        <div key={index} className={styles.materialRow} style={{ background: '#f2f2f2' }}>
          <div className={styles.materialRowInfo}>
            <Skel width={16} height={16} circle strong />
            <Skel width={190} height={14} strong />
          </div>
        </div>
      ))}
    </section>
  );
}

export function MaterialsLoadingSkeleton() {
  return (
    <>
      <span role="status" className="visually-hidden">
        Загрузка разделов и материалов…
      </span>
      <PageHeaderPlaceholder />
      <TabsPlaceholder />
      <div className={styles.toolbarRow}>
        <Skel width={240} height={38} />
        <div className={styles.toolbarActions}>
          <Skel width={142} height={38} />
          <Skel width={164} height={38} strong />
        </div>
      </div>
      <div className={styles.sectionsStack}>
        <MaterialSectionPlaceholder />
        <MaterialSectionPlaceholder />
      </div>
    </>
  );
}

export function NotesLoadingSkeleton() {
  return (
    <>
      <span role="status" className="visually-hidden">
        Загрузка заметок…
      </span>
      <PageHeaderPlaceholder />
      <TabsPlaceholder />
      <div className={styles.toolbarRow}>
        <Skel width={96} height={38} />
        <Skel width={144} height={38} strong />
      </div>
      <div className={styles.notesSplit}>
        <div className={styles.notesList}>
          {[0, 1, 2].map((index) => (
            <div key={index} className={styles.noteListCard}>
              <div className={styles.noteListTop}>
                <Skel width={196} height={16} strong />
                <Skel width={66} height={22} />
              </div>
              <div className={styles.noteListBottom}>
                <Skel width={64} height={22} />
                <Skel width={126} height={12} />
              </div>
            </div>
          ))}
        </div>
        <section className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <Skel width={220} height={24} strong />
            <div className={styles.toolbarActions}>
              <Skel width={108} height={32} />
              <Skel width={32} height={32} />
            </div>
          </div>
          <Skel width={210} height={14} />
          <div className={styles.panelDivider} />
          <div className={styles.infoStack}>
            <div>
              <Skel width={88} height={12} marginBottom={8} />
              <Skel width="100%" height={14} />
            </div>
            <div>
              <Skel width={68} height={12} marginBottom={8} />
              <Skel width="74%" height={14} />
            </div>
            <div>
              <Skel width={124} height={12} marginBottom={8} />
              <Skel width="68%" height={14} />
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
