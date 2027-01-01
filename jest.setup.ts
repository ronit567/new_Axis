// Global Jest setup for the Axis test harness.
//
// @testing-library/react-native v13 auto-registers its Jest matchers
// (e.g. `toBeOnTheScreen`, `toHaveTextContent`) — no manual `extend-expect`
// import is required. This file is the canonical place for global test setup
// (mocks, polyfills, matchers).

// Fonts count as already loaded.
//
// Every @expo/vector-icons icon checks `Font.isLoaded()` in its constructor and,
// when that is false, awaits `Font.loadAsync()` in componentDidMount and calls
// setState once it resolves. In a test that resolution lands after the test has
// finished: it is what produced the "An update to Icon inside a test was not
// wrapped in act(...)" warnings (eleven per full run, locally and on CI alike),
// and on a cold CI runner the load is slow enough that @testing-library's
// afterEach cleanup waits on it past the 20s hook timeout. That is why the same
// four icon-rendering tests in layout.test.tsx kept failing on CI while the
// suite's icon-free tests passed, and why a plain re-run sometimes cleared it.
//
// Reporting fonts as loaded makes an icon render the way it does in the app
// once fonts are ready, with no asynchronous work to outlive the test. Only the
// two loading functions are overridden; the rest of expo-font stays real.
jest.mock('expo-font', () => ({
  ...jest.requireActual('expo-font'),
  isLoaded: () => true,
  loadAsync: () => Promise.resolve(),
}));

// Never hand Node an immediate it did not create.
//
// A test that switches to fake timers and back can leave a fake immediate
// behind: <StatusBar> keeps one in a static field and clears it on unmount,
// which is after the test has restored the real timers. Node 20 (what CI runs)
// does not check what it is given. It lowers its count of pending immediates
// for the fake one too, so from then on it believes none are waiting and stops
// running them for the rest of the process. @testing-library's afterEach starts
// by awaiting an immediate, so the next suite in that worker times out, however
// unrelated it is. Newer Node versions ignore such a value, as this does.
const clearRealImmediate = global.clearImmediate;
global.clearImmediate = (immediate?: unknown) => {
  if (typeof immediate !== 'object' || immediate === null) return;
  if (!('_onImmediate' in immediate)) return;
  clearRealImmediate(immediate as NodeJS.Immediate);
};

export {};
