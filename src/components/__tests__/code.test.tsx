import { fireEvent, render } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import CodeInput, { emptyCode } from '../CodeInput';

it('accepts the entire pasted or autofilled code in one native field', () => {
  const onChange = jest.fn();
  const view = render(<CodeInput value={emptyCode()} onChange={onChange} />);
  const fields = view.UNSAFE_getAllByType(TextInput);
  expect(fields).toHaveLength(1);
  expect(fields[0].props.textContentType).toBe('oneTimeCode');
  fireEvent.changeText(fields[0], '023456'.slice(0, fields[0].props.maxLength));
  expect(onChange).toHaveBeenCalledWith('023456'.split(''));
});

// The platform cuts the text to maxLength before JavaScript sees it.
it.each(['123456', ' 123456', '123 456', 'Your code is 123456, valid for 5 minutes'])('accepts a pasted %p', text => {
  const onChange = jest.fn();
  const field = render(<CodeInput value={emptyCode()} onChange={onChange} />).UNSAFE_getByType(TextInput);
  fireEvent(field, 'changeText', text.slice(0, field.props.maxLength));
  expect(onChange.mock.calls[0][0]).toEqual('123456'.split(''));
});
